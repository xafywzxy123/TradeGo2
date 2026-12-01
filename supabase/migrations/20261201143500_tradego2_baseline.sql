-- TradeGo 2.0 schema baseline for a fresh Supabase database.

-- Captured 2026-12-01. Requires Supabase-managed Auth and Storage schemas.

-- Apply only to a database without TradeGo tables.

BEGIN;

SET LOCAL search_path = public, pg_catalog;

CREATE SCHEMA tradego_private AUTHORIZATION postgres;

REVOKE ALL ON SCHEMA tradego_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public."accounts" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "name" text DEFAULT '主账户'::text NOT NULL,
    "initial_capital" numeric(18,2) DEFAULT 0 NOT NULL,
    "currency" text DEFAULT 'USD'::text NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone
);

CREATE TABLE public."cash_transactions" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "account_id" uuid NOT NULL,
    "type" text NOT NULL,
    "amount" numeric(18,2) NOT NULL,
    "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
    "note" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone,
    "cycle_id" uuid NOT NULL
);

CREATE TABLE public."mistake_tags" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "name" text NOT NULL,
    "category" text DEFAULT '自定义'::text NOT NULL,
    "is_preset" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."profiles" (
    "id" uuid NOT NULL,
    "display_name" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."strategies" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "color" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone
);

CREATE TABLE public."symbols" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "code" text NOT NULL,
    "name" text NOT NULL,
    "contract_multiplier" numeric(24,8) DEFAULT 1 NOT NULL,
    "quantity_unit" text DEFAULT '单位'::text NOT NULL,
    "price_decimals" smallint DEFAULT 2 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."trade_images" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "trade_id" uuid NOT NULL,
    "storage_path" text NOT NULL,
    "file_name" text,
    "size_bytes" integer,
    "caption" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."trade_mistake_tags" (
    "trade_id" uuid NOT NULL,
    "tag_id" uuid NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."trade_stop_history" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "trade_id" uuid NOT NULL,
    "moved_at" timestamp with time zone DEFAULT now() NOT NULL,
    "stop_price" numeric(24,8) NOT NULL,
    "note" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."trades" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "account_id" uuid NOT NULL,
    "symbol_code" text NOT NULL,
    "direction" text NOT NULL,
    "opened_at" timestamp with time zone,
    "closed_at" timestamp with time zone,
    "status" text DEFAULT 'closed'::text NOT NULL,
    "final_net_pnl" numeric(18,2) NOT NULL,
    "currency" text DEFAULT 'USD'::text NOT NULL,
    "open_price" numeric(24,8),
    "close_price" numeric(24,8),
    "quantity" numeric(24,8),
    "quantity_unit" text,
    "initial_stop_price" numeric(24,8),
    "final_stop_price" numeric(24,8),
    "initial_risk_amount" numeric(18,2),
    "initial_risk_pct" numeric(9,4),
    "planned_rr" numeric(9,4),
    "r_multiple" numeric(22,4) GENERATED ALWAYS AS (CASE
    WHEN ((initial_risk_amount IS NOT NULL) AND (initial_risk_amount > (0)::numeric)) THEN (final_net_pnl / initial_risk_amount)
    ELSE NULL::numeric
END) STORED,
    "strategy_id" uuid,
    "timeframe" text,
    "entry_reason" text,
    "exit_reason" text,
    "trade_plan" text,
    "emotion_before" text,
    "emotion_after" text,
    "followed_plan" boolean,
    "violated_discipline" boolean,
    "early_exit" boolean,
    "impulsive" boolean,
    "chased" boolean,
    "broke_stop_rule" boolean,
    "emotion_affected" boolean,
    "mistake_tags" text[] DEFAULT '{}'::text[] NOT NULL,
    "review_notes" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone,
    "cycle_id" uuid NOT NULL
);

CREATE TABLE public."trading_cycles" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid DEFAULT auth.uid() NOT NULL,
    "account_id" uuid NOT NULL,
    "cycle_number" integer NOT NULL,
    "name" text,
    "initial_capital" numeric(20,2) DEFAULT 0 NOT NULL,
    "capital_mode" text DEFAULT 'reset'::text NOT NULL,
    "previous_cycle_id" uuid,
    "trade_limit" integer,
    "status" text DEFAULT 'active'::text NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "archived_at" timestamp with time zone,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "ending_capital" numeric(20,2),
    "ending_capital_at" timestamp with time zone
);

CREATE TABLE public."user_settings" (
    "user_id" uuid NOT NULL,
    "theme" text DEFAULT 'dark'::text NOT NULL,
    "timezone" text DEFAULT 'Asia/Shanghai'::text NOT NULL,
    "language" text DEFAULT 'zh-CN'::text NOT NULL,
    "sessions" jsonb DEFAULT '[{"end": "15:00", "name": "亚洲盘", "start": "08:00"}, {"end": "20:00", "name": "欧洲盘", "start": "15:00"}, {"end": "04:00", "name": "美盘", "start": "20:00"}]'::jsonb NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE tradego_private."mistake_tag_initializations" (
    "user_id" uuid NOT NULL,
    "initialized_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_currency_check" CHECK ((currency = 'USD'::text));

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_id_user_uk" UNIQUE (id, user_id);

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_initial_capital_check" CHECK ((initial_capital >= (0)::numeric));

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_initial_capital_finite_chk" CHECK (((initial_capital)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])));

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_name_check" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 50)));

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_pkey" PRIMARY KEY (id);

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_amount_chk" CHECK ((((type = 'adjustment'::text) AND (amount <> (0)::numeric)) OR ((type = ANY (ARRAY['deposit'::text, 'withdrawal'::text])) AND (amount > (0)::numeric))));

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_amount_finite_chk" CHECK (((amount)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])));

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_transactions_note_check" CHECK (((note IS NULL) OR (char_length(note) <= 500)));

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_transactions_pkey" PRIMARY KEY (id);

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_transactions_type_check" CHECK ((type = ANY (ARRAY['deposit'::text, 'withdrawal'::text, 'adjustment'::text])));

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_category_check" CHECK ((((char_length(category) >= 1) AND (char_length(category) <= 30)) AND (category = btrim(category)) AND (category !~ '^[[:space:]]*$'::text)));

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_check" CHECK ((isfinite(created_at) AND isfinite(updated_at)));

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_id_user_id_key" UNIQUE (id, user_id);

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_name_check" CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 50)) AND (name = btrim(name)) AND (name !~ '^[[:space:]]*$'::text)));

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_pkey" PRIMARY KEY (id);

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_sort_order_check" CHECK ((sort_order >= 0));

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_version_check" CHECK ((version >= 1));

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_display_name_check" CHECK (((display_name IS NULL) OR (char_length(display_name) <= 50)));

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_color_check" CHECK (((color IS NULL) OR (color ~ '^#[0-9A-Fa-f]{6}$'::text)));

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_description_check" CHECK (((description IS NULL) OR (char_length(description) <= 1000)));

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_id_user_uk" UNIQUE (id, user_id);

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_name_check" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 50)));

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_pkey" PRIMARY KEY (id);

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_allowed_code_chk" CHECK ((code = ANY (ARRAY['XAUUSD'::text, 'BTCUSD'::text, 'ETHUSD'::text])));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_code_check" CHECK ((code ~ '^[A-Z0-9._-]{2,20}$'::text));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_contract_multiplier_check" CHECK ((contract_multiplier > (0)::numeric));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_name_check" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 50)));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_pkey" PRIMARY KEY (id);

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_price_decimals_check" CHECK (((price_decimals >= 0) AND (price_decimals <= 10)));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_quantity_unit_check" CHECK ((char_length(quantity_unit) <= 20));

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_user_code_uk" UNIQUE (user_id, code);

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_caption_check" CHECK (((caption IS NULL) OR (char_length(caption) <= 500)));

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_file_name_check" CHECK (((file_name IS NULL) OR (char_length(file_name) <= 200)));

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_path_chk" CHECK ((storage_path ~~ ((user_id)::text || '/%'::text)));

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_pkey" PRIMARY KEY (id);

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_size_bytes_check" CHECK (((size_bytes IS NULL) OR (size_bytes >= 0)));

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_storage_path_key" UNIQUE (storage_path);

ALTER TABLE public.trade_mistake_tags ADD CONSTRAINT "trade_mistake_tags_pkey" PRIMARY KEY (trade_id, tag_id);

ALTER TABLE public.trade_mistake_tags ADD CONSTRAINT "trade_mistake_tags_time_check" CHECK (isfinite(created_at));

ALTER TABLE public.trade_stop_history ADD CONSTRAINT "trade_stop_history_note_check" CHECK (((note IS NULL) OR (char_length(note) <= 500)));

ALTER TABLE public.trade_stop_history ADD CONSTRAINT "trade_stop_history_pkey" PRIMARY KEY (id);

ALTER TABLE public.trade_stop_history ADD CONSTRAINT "trade_stop_history_stop_price_check" CHECK ((stop_price > (0)::numeric));

ALTER TABLE tradego_private.mistake_tag_initializations ADD CONSTRAINT "mistake_tag_init_time_check" CHECK (isfinite(initialized_at));

ALTER TABLE tradego_private.mistake_tag_initializations ADD CONSTRAINT "mistake_tag_initializations_pkey" PRIMARY KEY (user_id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_allowed_symbol_chk" CHECK ((symbol_code = ANY (ARRAY['XAUUSD'::text, 'BTCUSD'::text, 'ETHUSD'::text])));

ALTER TABLE public.trades ADD CONSTRAINT "trades_close_price_check" CHECK ((close_price > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_currency_check" CHECK ((currency = 'USD'::text));

ALTER TABLE public.trades ADD CONSTRAINT "trades_direction_check" CHECK ((direction = ANY (ARRAY['long'::text, 'short'::text])));

ALTER TABLE public.trades ADD CONSTRAINT "trades_emotion_after_check" CHECK (((emotion_after IS NULL) OR (char_length(emotion_after) <= 50)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_emotion_before_check" CHECK (((emotion_before IS NULL) OR (char_length(emotion_before) <= 50)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_entry_reason_check" CHECK (((entry_reason IS NULL) OR (char_length(entry_reason) <= 5000)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_exit_reason_check" CHECK (((exit_reason IS NULL) OR (char_length(exit_reason) <= 5000)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_final_stop_price_check" CHECK ((final_stop_price > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_id_user_uk" UNIQUE (id, user_id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_initial_risk_amount_check" CHECK ((initial_risk_amount > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_initial_risk_pct_check" CHECK (((initial_risk_pct > (0)::numeric) AND (initial_risk_pct <= (100)::numeric)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_initial_stop_price_check" CHECK ((initial_stop_price > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_numeric_finite_chk" CHECK ((((final_net_pnl)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((open_price)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((close_price)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((quantity)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((initial_stop_price)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((final_stop_price)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((initial_risk_amount)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((initial_risk_pct)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((planned_rr)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((r_multiple)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text]))));

ALTER TABLE public.trades ADD CONSTRAINT "trades_open_price_check" CHECK ((open_price > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_pkey" PRIMARY KEY (id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_planned_rr_check" CHECK ((planned_rr > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_quantity_check" CHECK ((quantity > (0)::numeric));

ALTER TABLE public.trades ADD CONSTRAINT "trades_quantity_unit_check" CHECK (((quantity_unit IS NULL) OR (char_length(quantity_unit) <= 20)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_review_notes_check" CHECK (((review_notes IS NULL) OR (char_length(review_notes) <= 10000)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_status_check" CHECK ((status = 'closed'::text));

ALTER TABLE public.trades ADD CONSTRAINT "trades_time_finite_chk" CHECK ((((opened_at IS NULL) OR isfinite(opened_at)) AND ((closed_at IS NULL) OR isfinite(closed_at)) AND isfinite(created_at) AND isfinite(updated_at)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_time_order_chk" CHECK (((opened_at IS NULL) OR (closed_at >= opened_at)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_timeframe_check" CHECK (((timeframe IS NULL) OR (char_length(timeframe) <= 20)));

ALTER TABLE public.trades ADD CONSTRAINT "trades_trade_plan_check" CHECK (((trade_plan IS NULL) OR (char_length(trade_plan) <= 5000)));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_archive_check" CHECK ((((status = 'active'::text) AND (archived_at IS NULL)) OR ((status = 'archived'::text) AND (archived_at IS NOT NULL))));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_capital_check" CHECK (((initial_capital >= (0)::numeric) AND ((initial_capital)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text]))));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_capital_source_check" CHECK ((((capital_mode = 'carry'::text) AND (previous_cycle_id IS NOT NULL)) OR ((capital_mode = 'reset'::text) AND (previous_cycle_id IS NULL))));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_ending_capital_chk" CHECK (((ending_capital IS NULL) OR ((ending_capital)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text]))));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_ending_capital_time_chk" CHECK ((((status = 'active'::text) AND (ending_capital IS NULL) AND (ending_capital_at IS NULL)) OR ((status = 'archived'::text) AND (ending_capital IS NOT NULL) AND (ending_capital_at IS NOT NULL))));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_id_account_user_uk" UNIQUE (id, account_id, user_id);

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_id_user_uk" UNIQUE (id, user_id);

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_limit_check" CHECK ((trade_limit > 0));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_mode_check" CHECK ((capital_mode = ANY (ARRAY['carry'::text, 'reset'::text])));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_number_check" CHECK ((cycle_number > 0));

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_pkey" PRIMARY KEY (id);

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])));

ALTER TABLE public.user_settings ADD CONSTRAINT "user_settings_pkey" PRIMARY KEY (user_id);

ALTER TABLE public.user_settings ADD CONSTRAINT "user_settings_theme_check" CHECK ((theme = ANY (ARRAY['dark'::text, 'light'::text])));

CREATE UNIQUE INDEX accounts_one_default_idx ON public.accounts USING btree (user_id) WHERE (is_default AND (deleted_at IS NULL));

CREATE INDEX cash_account_idx ON public.cash_transactions USING btree (account_id);

CREATE INDEX cash_transactions_cycle_idx ON public.cash_transactions USING btree (cycle_id) WHERE (cycle_id IS NOT NULL);

CREATE INDEX cash_user_time_idx ON public.cash_transactions USING btree (user_id, occurred_at DESC) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX mistake_tags_user_name_uk ON public.mistake_tags USING btree (user_id, lower(name));

CREATE INDEX stop_hist_trade_idx ON public.trade_stop_history USING btree (trade_id, moved_at);

CREATE UNIQUE INDEX strategies_name_uk ON public.strategies USING btree (user_id, lower(name)) WHERE (deleted_at IS NULL);

CREATE INDEX strategies_user_idx ON public.strategies USING btree (user_id) WHERE (deleted_at IS NULL);

CREATE INDEX symbols_user_idx ON public.symbols USING btree (user_id, sort_order);

CREATE INDEX trade_images_trade_idx ON public.trade_images USING btree (trade_id);

CREATE INDEX trade_mistake_tags_user_tag_idx ON public.trade_mistake_tags USING btree (user_id, tag_id);

CREATE INDEX trade_mistake_tags_user_trade_idx ON public.trade_mistake_tags USING btree (user_id, trade_id);

CREATE INDEX trades_cycle_idx ON public.trades USING btree (cycle_id) WHERE (cycle_id IS NOT NULL);

CREATE INDEX trades_mistake_tags_idx ON public.trades USING gin (mistake_tags);

CREATE INDEX trades_user_closed_idx ON public.trades USING btree (user_id, closed_at DESC NULLS LAST) WHERE (deleted_at IS NULL);

CREATE INDEX trades_user_direction_idx ON public.trades USING btree (user_id, direction) WHERE (deleted_at IS NULL);

CREATE INDEX trades_user_strategy_idx ON public.trades USING btree (user_id, strategy_id) WHERE (deleted_at IS NULL);

CREATE INDEX trades_user_symbol_closed_idx ON public.trades USING btree (user_id, symbol_code, closed_at DESC NULLS LAST) WHERE (deleted_at IS NULL);

CREATE INDEX trades_user_updated_idx ON public.trades USING btree (user_id, updated_at);

CREATE UNIQUE INDEX trading_cycles_account_number_uk ON public.trading_cycles USING btree (account_id, cycle_number);

CREATE UNIQUE INDEX trading_cycles_one_active_per_account_idx ON public.trading_cycles USING btree (account_id) WHERE (status = 'active'::text);

CREATE INDEX trading_cycles_user_started_idx ON public.trading_cycles USING btree (user_id, started_at DESC);

ALTER TABLE public.accounts ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_account_fk" FOREIGN KEY (account_id, user_id) REFERENCES accounts(id, user_id);

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_transactions_cycle_account_user_fk" FOREIGN KEY (cycle_id, account_id, user_id) REFERENCES trading_cycles(id, account_id, user_id);

ALTER TABLE public.cash_transactions ADD CONSTRAINT "cash_transactions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.mistake_tags ADD CONSTRAINT "mistake_tags_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.strategies ADD CONSTRAINT "strategies_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.symbols ADD CONSTRAINT "symbols_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_trade_fk" FOREIGN KEY (trade_id, user_id) REFERENCES trades(id, user_id) ON DELETE CASCADE;

ALTER TABLE public.trade_images ADD CONSTRAINT "trade_images_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.trade_mistake_tags ADD CONSTRAINT "trade_mistake_tags_tag_fk" FOREIGN KEY (tag_id, user_id) REFERENCES mistake_tags(id, user_id) ON DELETE RESTRICT;

ALTER TABLE public.trade_mistake_tags ADD CONSTRAINT "trade_mistake_tags_trade_fk" FOREIGN KEY (trade_id, user_id) REFERENCES trades(id, user_id) ON DELETE CASCADE;

ALTER TABLE public.trade_stop_history ADD CONSTRAINT "stop_hist_trade_fk" FOREIGN KEY (trade_id, user_id) REFERENCES trades(id, user_id) ON DELETE CASCADE;

ALTER TABLE public.trade_stop_history ADD CONSTRAINT "trade_stop_history_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE tradego_private.mistake_tag_initializations ADD CONSTRAINT "mistake_tag_initializations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.trades ADD CONSTRAINT "trades_account_fk" FOREIGN KEY (account_id, user_id) REFERENCES accounts(id, user_id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_cycle_account_user_fk" FOREIGN KEY (cycle_id, account_id, user_id) REFERENCES trading_cycles(id, account_id, user_id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_strategy_fk" FOREIGN KEY (strategy_id, user_id) REFERENCES strategies(id, user_id);

ALTER TABLE public.trades ADD CONSTRAINT "trades_symbol_fk" FOREIGN KEY (user_id, symbol_code) REFERENCES symbols(user_id, code) ON UPDATE CASCADE;

ALTER TABLE public.trades ADD CONSTRAINT "trades_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_account_fk" FOREIGN KEY (account_id, user_id) REFERENCES accounts(id, user_id);

ALTER TABLE public.trading_cycles ADD CONSTRAINT "trading_cycles_previous_account_user_fk" FOREIGN KEY (previous_cycle_id, account_id, user_id) REFERENCES trading_cycles(id, account_id, user_id);

ALTER TABLE public.user_settings ADD CONSTRAINT "user_settings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

REVOKE ALL ON TABLE public."accounts" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."accounts" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."accounts" TO service_role;

ALTER TABLE public."accounts" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."cash_transactions" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."cash_transactions" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."cash_transactions" TO service_role;

ALTER TABLE public."cash_transactions" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."mistake_tags" FROM PUBLIC, anon, authenticated, service_role;

GRANT TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."mistake_tags" TO service_role;

GRANT SELECT ON TABLE public."mistake_tags" TO authenticated;

ALTER TABLE public."mistake_tags" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."profiles" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE ON TABLE public."profiles" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."profiles" TO service_role;

ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."strategies" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."strategies" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."strategies" TO service_role;

ALTER TABLE public."strategies" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."symbols" FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public."symbols" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."symbols" TO service_role;

ALTER TABLE public."symbols" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."trade_images" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."trade_images" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."trade_images" TO service_role;

ALTER TABLE public."trade_images" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."trade_mistake_tags" FROM PUBLIC, anon, authenticated, service_role;

GRANT TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."trade_mistake_tags" TO service_role;

GRANT SELECT, DELETE ON TABLE public."trade_mistake_tags" TO authenticated;

ALTER TABLE public."trade_mistake_tags" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."trade_stop_history" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."trade_stop_history" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."trade_stop_history" TO service_role;

ALTER TABLE public."trade_stop_history" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."trades" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."trades" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."trades" TO service_role;

ALTER TABLE public."trades" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."trading_cycles" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."trading_cycles" TO service_role;

GRANT SELECT ON TABLE public."trading_cycles" TO authenticated;

ALTER TABLE public."trading_cycles" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."user_settings" FROM PUBLIC, anon, authenticated, service_role;

GRANT INSERT, SELECT, UPDATE, DELETE ON TABLE public."user_settings" TO authenticated;

GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public."user_settings" TO service_role;

ALTER TABLE public."user_settings" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE tradego_private."mistake_tag_initializations" FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE tradego_private."mistake_tag_initializations" ENABLE ROW LEVEL SECURITY;

GRANT INSERT ("id") ON TABLE public.mistake_tags TO authenticated;

GRANT INSERT ("name"), UPDATE ("name") ON TABLE public.mistake_tags TO authenticated;

GRANT INSERT ("category"), UPDATE ("category") ON TABLE public.mistake_tags TO authenticated;

GRANT INSERT ("is_active"), UPDATE ("is_active") ON TABLE public.mistake_tags TO authenticated;

GRANT INSERT ("sort_order"), UPDATE ("sort_order") ON TABLE public.mistake_tags TO authenticated;

GRANT INSERT ("trade_id") ON TABLE public.trade_mistake_tags TO authenticated;

GRANT INSERT ("tag_id") ON TABLE public.trade_mistake_tags TO authenticated;

CREATE OR REPLACE FUNCTION tradego_private.tg_bump_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.user_id is distinct from old.user_id then
      raise exception 'user_id 不允许修改';
        end if;
          new.version := old.version + 1;
            new.updated_at := now();
              return new;
              end
              $function$;

REVOKE ALL ON FUNCTION tradego_private.tg_bump_version() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.tg_bump_version() TO service_role;

CREATE OR REPLACE FUNCTION public.tg_touch_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
              begin
                new.updated_at := now();
                  return new;
                  end
                  $function$;

REVOKE ALL ON FUNCTION public.tg_touch_profile() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.tg_touch_profile() TO service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO public.profiles (
            id,display_name
                ) VALUES (
                        new.id,
                                split_part(coalesce(new.email,''),'@',1)
                                    );

                                        INSERT INTO public.user_settings (user_id)
                                            VALUES (new.id);

                                                INSERT INTO public.accounts (
                                                        user_id,name,is_default
                                                            ) VALUES (
                                                                    new.id,'主账户',true
                                                                        );

                                                                            INSERT INTO public.symbols (
                                                                                    user_id,code,name,contract_multiplier,
                                                                                            quantity_unit,price_decimals,sort_order
                                                                                                ) VALUES
                                                                                                        (new.id,'XAUUSD','黄金',100,'手',2,1),
                                                                                                                (new.id,'BTCUSD','比特币',1,'BTC',2,2),
                                                                                                                        (new.id,'ETHUSD','以太坊',1,'ETH',2,3);

                                                                                                                            PERFORM tradego_private.initialize_mistake_tags(
                                                                                                                                    new.id
                                                                                                                                        );

                                                                                                                                            RETURN new;
                                                                                                                                            END;
                                                                                                                                            $function$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.handle_new_user() TO service_role;

CREATE OR REPLACE FUNCTION tradego_private.enforce_trade_cycle_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_status text;
        v_user_id uuid;
            v_account_id uuid;
                v_cycle_id uuid;
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                            v_user_id := OLD.user_id;
                                    v_account_id := OLD.account_id;
                                            v_cycle_id := OLD.cycle_id;
                                                ELSE
                                                        v_user_id := NEW.user_id;
                                                                v_account_id := NEW.account_id;
                                                                        v_cycle_id := NEW.cycle_id;
                                                                            END IF;

                                                                                IF auth.uid() IS NULL
                                                                                       OR auth.uid() IS DISTINCT FROM v_user_id THEN
                                                                                               RAISE EXCEPTION '无权操作该交易';
                                                                                                   END IF;

                                                                                                       IF TG_OP = 'UPDATE' THEN
                                                                                                               IF NEW.user_id IS DISTINCT FROM OLD.user_id
                                                                                                                          OR NEW.account_id IS DISTINCT FROM OLD.account_id
                                                                                                                                     OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id THEN
                                                                                                                                                 RAISE EXCEPTION '交易所属用户、账户及周期不能修改';
                                                                                                                                                         END IF;
                                                                                                                                                             END IF;

                                                                                                                                                                 IF v_cycle_id IS NULL THEN
                                                                                                                                                                         RAISE EXCEPTION '交易必须关联交易周期';
                                                                                                                                                                             END IF;

                                                                                                                                                                                 SELECT status INTO v_status
                                                                                                                                                                                     FROM public.trading_cycles
                                                                                                                                                                                         WHERE id = v_cycle_id
                                                                                                                                                                                               AND user_id = v_user_id
                                                                                                                                                                                                     AND account_id = v_account_id
                                                                                                                                                                                                         FOR UPDATE;

                                                                                                                                                                                                             IF NOT FOUND THEN
                                                                                                                                                                                                                     RAISE EXCEPTION '交易周期不存在或归属错误';
                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                             IF v_status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                                                                     RAISE EXCEPTION '已封存周期的交易不能修改或删除';
                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                             IF TG_OP = 'DELETE' THEN
                                                                                                                                                                                                                                                     RETURN OLD;
                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                             RETURN NEW;
                                                                                                                                                                                                                                                             END;
                                                                                                                                                                                                                                                             $function$;

REVOKE ALL ON FUNCTION tradego_private.enforce_trade_cycle_limit() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.enforce_trade_cycle_limit() TO service_role;

CREATE OR REPLACE FUNCTION tradego_private.guard_cycle_cash_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_status text;
        v_user_id uuid;
            v_account_id uuid;
                v_cycle_id uuid;
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                            v_user_id := OLD.user_id;
                                    v_account_id := OLD.account_id;
                                            v_cycle_id := OLD.cycle_id;
                                                ELSE
                                                        v_user_id := NEW.user_id;
                                                                v_account_id := NEW.account_id;
                                                                        v_cycle_id := NEW.cycle_id;
                                                                            END IF;

                                                                                IF auth.uid() IS NULL
                                                                                       OR auth.uid() IS DISTINCT FROM v_user_id THEN
                                                                                               RAISE EXCEPTION '无权操作该资金流水';
                                                                                                   END IF;

                                                                                                       IF TG_OP = 'UPDATE' THEN
                                                                                                               IF NEW.user_id IS DISTINCT FROM OLD.user_id
                                                                                                                          OR NEW.account_id IS DISTINCT FROM OLD.account_id
                                                                                                                                     OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id THEN
                                                                                                                                                 RAISE EXCEPTION '资金流水所属用户、账户及周期不能修改';
                                                                                                                                                         END IF;
                                                                                                                                                             END IF;

                                                                                                                                                                 IF v_cycle_id IS NULL THEN
                                                                                                                                                                         RAISE EXCEPTION '资金流水必须关联交易周期';
                                                                                                                                                                             END IF;

                                                                                                                                                                                 SELECT status INTO v_status
                                                                                                                                                                                     FROM public.trading_cycles
                                                                                                                                                                                         WHERE id = v_cycle_id
                                                                                                                                                                                               AND user_id = v_user_id
                                                                                                                                                                                                     AND account_id = v_account_id
                                                                                                                                                                                                         FOR UPDATE;

                                                                                                                                                                                                             IF NOT FOUND THEN
                                                                                                                                                                                                                     RAISE EXCEPTION '交易周期不存在或归属错误';
                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                             IF v_status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                                                                     RAISE EXCEPTION '已封存周期的资金流水不能新增、修改或删除';
                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                             IF TG_OP = 'DELETE' THEN
                                                                                                                                                                                                                                                     RETURN OLD;
                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                             RETURN NEW;
                                                                                                                                                                                                                                                             END;
                                                                                                                                                                                                                                                             $function$;

REVOKE ALL ON FUNCTION tradego_private.guard_cycle_cash_transaction() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.guard_cycle_cash_transaction() TO service_role;

CREATE OR REPLACE FUNCTION tradego_private.create_trading_cycle(p_account_id uuid, p_capital_mode text, p_initial_capital numeric DEFAULT NULL::numeric, p_trade_limit integer DEFAULT NULL::integer, p_name text DEFAULT NULL::text)
 RETURNS trading_cycles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
                    DECLARE
                        v_user_id uuid;
                            v_cycle_number integer;
                                v_initial_capital numeric;
                                    v_previous_cycle_id uuid;
                                        v_previous_cycle public.trading_cycles%ROWTYPE;
                                            v_new_cycle public.trading_cycles%ROWTYPE;
                                            BEGIN
                                                v_user_id := auth.uid();

                                                    IF v_user_id IS NULL THEN
                                                            RAISE EXCEPTION '请先登录';
                                                                END IF;

                                                                    IF p_account_id IS NULL THEN
                                                                            RAISE EXCEPTION '必须指定交易账户';
                                                                                END IF;

                                                                                    IF p_capital_mode IS NULL
                                                                                           OR p_capital_mode NOT IN ('carry', 'reset')
                                                                                               THEN
                                                                                                       RAISE EXCEPTION '无效的初始资金来源';
                                                                                                           END IF;

                                                                                                               IF p_trade_limit IS NOT NULL THEN
                                                                                                                       RAISE EXCEPTION '交易笔数上限功能已取消';
                                                                                                                           END IF;

                                                                                                                               PERFORM 1
                                                                                                                                   FROM public.accounts
                                                                                                                                       WHERE id = p_account_id
                                                                                                                                             AND user_id = v_user_id
                                                                                                                                                   AND deleted_at IS NULL
                                                                                                                                                       FOR NO KEY UPDATE;

                                                                                                                                                           IF NOT FOUND THEN
                                                                                                                                                                   RAISE EXCEPTION '交易账户不存在或无权访问';
                                                                                                                                                                       END IF;

                                                                                                                                                                           IF EXISTS (
                                                                                                                                                                                   SELECT 1
                                                                                                                                                                                           FROM public.trading_cycles
                                                                                                                                                                                                   WHERE account_id = p_account_id
                                                                                                                                                                                                             AND user_id = v_user_id
                                                                                                                                                                                                                       AND status = 'active'
                                                                                                                                                                                                                           ) THEN
                                                                                                                                                                                                                                   RAISE EXCEPTION '当前账户已有活跃交易周期';
                                                                                                                                                                                                                                       END IF;

                                                                                                                                                                                                                                           SELECT COALESCE(MAX(cycle_number), 0) + 1
                                                                                                                                                                                                                                               INTO v_cycle_number
                                                                                                                                                                                                                                                   FROM public.trading_cycles
                                                                                                                                                                                                                                                       WHERE account_id = p_account_id
                                                                                                                                                                                                                                                             AND user_id = v_user_id;

                                                                                                                                                                                                                                                                 IF p_capital_mode = 'reset' THEN

                                                                                                                                                                                                                                                                         IF p_initial_capital IS NULL THEN
                                                                                                                                                                                                                                                                                     RAISE EXCEPTION '请输入初始资金';
                                                                                                                                                                                                                                                                                             END IF;

                                                                                                                                                                                                                                                                                                     v_initial_capital := p_initial_capital;
                                                                                                                                                                                                                                                                                                             v_previous_cycle_id := NULL;

                                                                                                                                                                                                                                                                                                                 ELSE

                                                                                                                                                                                                                                                                                                                         IF p_initial_capital IS NOT NULL THEN
                                                                                                                                                                                                                                                                                                                                     RAISE EXCEPTION '承接资金时不能手动指定初始资金';
                                                                                                                                                                                                                                                                                                                                             END IF;

                                                                                                                                                                                                                                                                                                                                                     SELECT *
                                                                                                                                                                                                                                                                                                                                                             INTO v_previous_cycle
                                                                                                                                                                                                                                                                                                                                                                     FROM public.trading_cycles
                                                                                                                                                                                                                                                                                                                                                                             WHERE account_id = p_account_id
                                                                                                                                                                                                                                                                                                                                                                                       AND user_id = v_user_id
                                                                                                                                                                                                                                                                                                                                                                                               ORDER BY cycle_number DESC
                                                                                                                                                                                                                                                                                                                                                                                                       LIMIT 1
                                                                                                                                                                                                                                                                                                                                                                                                               FOR UPDATE;

                                                                                                                                                                                                                                                                                                                                                                                                                       IF NOT FOUND THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                   RAISE EXCEPTION '没有可承接的历史交易周期';
                                                                                                                                                                                                                                                                                                                                                                                                                                           END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                   IF v_previous_cycle.status IS DISTINCT FROM 'archived'
                                                                                                                                                                                                                                                                                                                                                                                                                                                              OR v_previous_cycle.ending_capital IS NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                         OR v_previous_cycle.ending_capital_at IS NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             RAISE EXCEPTION '上一周期尚未完成封存结算';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             IF v_previous_cycle.ending_capital < 0 THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         RAISE EXCEPTION '上一周期结束资金为负数，请手动设置新周期初始资金';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         v_initial_capital :=
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     v_previous_cycle.ending_capital;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             v_previous_cycle_id :=
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         v_previous_cycle.id;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 IF v_initial_capital::text IN (
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         'NaN', 'Infinity', '-Infinity'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             ) THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     RAISE EXCEPTION '初始资金包含非法数值';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             IF v_initial_capital < 0 THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     RAISE EXCEPTION '初始资金不能为负数';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             IF v_initial_capital > 999999999999999999.99 THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     RAISE EXCEPTION '初始资金超出允许范围';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             IF v_initial_capital <>
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    ROUND(v_initial_capital, 2)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                RAISE EXCEPTION '初始资金最多保留两位小数';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        INSERT INTO public.trading_cycles (
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                user_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        account_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                cycle_number,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        name,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                initial_capital,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        capital_mode,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                previous_cycle_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        trade_limit,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                status
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    )
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        VALUES (
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                v_user_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        p_account_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                v_cycle_number,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        COALESCE(
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    NULLIF(TRIM(p_name), ''),
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                '周期 ' || v_cycle_number
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        ),
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                v_initial_capital,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        p_capital_mode,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                v_previous_cycle_id,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        NULL,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                'active'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    )
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        RETURNING * INTO v_new_cycle;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            RETURN v_new_cycle;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            END;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            $function$;

REVOKE ALL ON FUNCTION tradego_private.create_trading_cycle(uuid, text, numeric, integer, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.create_trading_cycle(uuid, text, numeric, integer, text) TO service_role;

GRANT EXECUTE ON FUNCTION tradego_private.create_trading_cycle(uuid, text, numeric, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION tradego_private.guard_trading_cycle_mutations()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION '交易周期不允许删除';
                END IF;

                    IF OLD.status = 'archived' THEN
                            RAISE EXCEPTION '已封存周期不允许修改';
                                END IF;

                                    IF current_user <> 'postgres'
                                           OR auth.uid() IS NULL
                                                  OR auth.uid() IS DISTINCT FROM OLD.user_id
                                                      THEN
                                                              RAISE EXCEPTION '无权直接修改交易周期';
                                                                  END IF;

                                                                      IF OLD.status IS DISTINCT FROM 'active'
                                                                             OR NEW.status IS DISTINCT FROM 'archived'
                                                                                 THEN
                                                                                         RAISE EXCEPTION '不允许直接修改周期状态';
                                                                                             END IF;

                                                                                                 IF ROW(
                                                                                                         NEW.id,
                                                                                                                 NEW.user_id,
                                                                                                                         NEW.account_id,
                                                                                                                                 NEW.cycle_number,
                                                                                                                                         NEW.name,
                                                                                                                                                 NEW.initial_capital,
                                                                                                                                                         NEW.capital_mode,
                                                                                                                                                                 NEW.previous_cycle_id,
                                                                                                                                                                         NEW.trade_limit,
                                                                                                                                                                                 NEW.started_at,
                                                                                                                                                                                         NEW.created_at,
                                                                                                                                                                                                 NEW.version
                                                                                                                                                                                                     ) IS DISTINCT FROM ROW(
                                                                                                                                                                                                             OLD.id,
                                                                                                                                                                                                                     OLD.user_id,
                                                                                                                                                                                                                             OLD.account_id,
                                                                                                                                                                                                                                     OLD.cycle_number,
                                                                                                                                                                                                                                             OLD.name,
                                                                                                                                                                                                                                                     OLD.initial_capital,
                                                                                                                                                                                                                                                             OLD.capital_mode,
                                                                                                                                                                                                                                                                     OLD.previous_cycle_id,
                                                                                                                                                                                                                                                                             OLD.trade_limit,
                                                                                                                                                                                                                                                                                     OLD.started_at,
                                                                                                                                                                                                                                                                                             OLD.created_at,
                                                                                                                                                                                                                                                                                                     OLD.version
                                                                                                                                                                                                                                                                                                         ) THEN
                                                                                                                                                                                                                                                                                                                 RAISE EXCEPTION '周期固定字段不允许修改';
                                                                                                                                                                                                                                                                                                                     END IF;

                                                                                                                                                                                                                                                                                                                         IF NEW.ending_capital IS NULL
                                                                                                                                                                                                                                                                                                                                OR NEW.ending_capital_at IS NULL
                                                                                                                                                                                                                                                                                                                                       OR NEW.archived_at IS NULL
                                                                                                                                                                                                                                                                                                                                           THEN
                                                                                                                                                                                                                                                                                                                                                   RAISE EXCEPTION '周期封存结算数据不完整';
                                                                                                                                                                                                                                                                                                                                                       END IF;

                                                                                                                                                                                                                                                                                                                                                           IF NEW.ending_capital::text IN (
                                                                                                                                                                                                                                                                                                                                                                   'NaN', 'Infinity', '-Infinity'
                                                                                                                                                                                                                                                                                                                                                                       ) THEN
                                                                                                                                                                                                                                                                                                                                                                               RAISE EXCEPTION '结束资金包含非法数值';
                                                                                                                                                                                                                                                                                                                                                                                   END IF;

                                                                                                                                                                                                                                                                                                                                                                                       NEW.version := OLD.version + 1;
                                                                                                                                                                                                                                                                                                                                                                                           NEW.updated_at := now();

                                                                                                                                                                                                                                                                                                                                                                                               RETURN NEW;
                                                                                                                                                                                                                                                                                                                                                                                               END;
                                                                                                                                                                                                                                                                                                                                                                                               $function$;

REVOKE ALL ON FUNCTION tradego_private.guard_trading_cycle_mutations() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.guard_trading_cycle_mutations() TO service_role;

CREATE OR REPLACE FUNCTION tradego_private.archive_trading_cycle(p_cycle_id uuid)
 RETURNS trading_cycles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
    DECLARE
        v_user_id uuid;
            v_account_id uuid;
                v_cycle public.trading_cycles%ROWTYPE;
                    v_trade_pnl numeric;
                        v_cash_total numeric;
                            v_ending_capital numeric;
                            BEGIN
                                v_user_id := auth.uid();

                                    IF v_user_id IS NULL THEN
                                            RAISE EXCEPTION '请先登录';
                                                END IF;

                                                    SELECT account_id
                                                        INTO v_account_id
                                                            FROM public.trading_cycles
                                                                WHERE id = p_cycle_id
                                                                    AND user_id = v_user_id;

                                                                        IF NOT FOUND THEN
                                                                                RAISE EXCEPTION '交易周期不存在或无权访问';
                                                                                    END IF;

                                                                                        PERFORM 1
                                                                                            FROM public.accounts
                                                                                                WHERE id = v_account_id
                                                                                                    AND user_id = v_user_id
                                                                                                        AND deleted_at IS NULL
                                                                                                            FOR NO KEY UPDATE;

                                                                                                                IF NOT FOUND THEN
                                                                                                                        RAISE EXCEPTION '交易账户不存在或已删除';
                                                                                                                            END IF;

                                                                                                                                SELECT *
                                                                                                                                    INTO v_cycle
                                                                                                                                        FROM public.trading_cycles
                                                                                                                                            WHERE id = p_cycle_id
                                                                                                                                                AND user_id = v_user_id
                                                                                                                                                    AND account_id = v_account_id
                                                                                                                                                        FOR UPDATE;

                                                                                                                                                            IF NOT FOUND THEN
                                                                                                                                                                    RAISE EXCEPTION '交易周期不存在';
                                                                                                                                                                        END IF;

                                                                                                                                                                            IF v_cycle.status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                    RAISE EXCEPTION '只有活跃周期可以封存';
                                                                                                                                                                                        END IF;

                                                                                                                                                                                            SELECT COALESCE(SUM(final_net_pnl), 0)
                                                                                                                                                                                                INTO v_trade_pnl
                                                                                                                                                                                                    FROM public.trades
                                                                                                                                                                                                        WHERE cycle_id = p_cycle_id
                                                                                                                                                                                                            AND user_id = v_user_id
                                                                                                                                                                                                                AND account_id = v_account_id
                                                                                                                                                                                                                    AND deleted_at IS NULL;

                                                                                                                                                                                                                        SELECT COALESCE(SUM(
                                                                                                                                                                                                                                CASE
                                                                                                                                                                                                                                            WHEN type = 'deposit' THEN amount
                                                                                                                                                                                                                                                        WHEN type = 'withdrawal' THEN -amount
                                                                                                                                                                                                                                                                    WHEN type = 'adjustment' THEN amount
                                                                                                                                                                                                                                                                            END
                                                                                                                                                                                                                                                                                ), 0)
                                                                                                                                                                                                                                                                                    INTO v_cash_total
                                                                                                                                                                                                                                                                                        FROM public.cash_transactions
                                                                                                                                                                                                                                                                                            WHERE cycle_id = p_cycle_id
                                                                                                                                                                                                                                                                                                AND user_id = v_user_id
                                                                                                                                                                                                                                                                                                    AND account_id = v_account_id
                                                                                                                                                                                                                                                                                                        AND deleted_at IS NULL;

                                                                                                                                                                                                                                                                                                            v_ending_capital :=
                                                                                                                                                                                                                                                                                                                    v_cycle.initial_capital
                                                                                                                                                                                                                                                                                                                            + v_trade_pnl
                                                                                                                                                                                                                                                                                                                                    + v_cash_total;

                                                                                                                                                                                                                                                                                                                                        IF v_ending_capital::text IN (
                                                                                                                                                                                                                                                                                                                                                'NaN', 'Infinity', '-Infinity'
                                                                                                                                                                                                                                                                                                                                                    ) THEN
                                                                                                                                                                                                                                                                                                                                                            RAISE EXCEPTION '结束资金包含非法数值';
                                                                                                                                                                                                                                                                                                                                                                END IF;

                                                                                                                                                                                                                                                                                                                                                                    IF ABS(v_ending_capital)
                                                                                                                                                                                                                                                                                                                                                                            > 999999999999999999.99 THEN
                                                                                                                                                                                                                                                                                                                                                                                    RAISE EXCEPTION '结束资金超出允许范围';
                                                                                                                                                                                                                                                                                                                                                                                        END IF;

                                                                                                                                                                                                                                                                                                                                                                                            UPDATE public.trading_cycles
                                                                                                                                                                                                                                                                                                                                                                                                SET
                                                                                                                                                                                                                                                                                                                                                                                                        ending_capital = v_ending_capital,
                                                                                                                                                                                                                                                                                                                                                                                                                ending_capital_at = now(),
                                                                                                                                                                                                                                                                                                                                                                                                                        status = 'archived',
                                                                                                                                                                                                                                                                                                                                                                                                                                archived_at = now(),
                                                                                                                                                                                                                                                                                                                                                                                                                                        updated_at = now()
                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE id = p_cycle_id
                                                                                                                                                                                                                                                                                                                                                                                                                                                AND user_id = v_user_id
                                                                                                                                                                                                                                                                                                                                                                                                                                                    AND account_id = v_account_id
                                                                                                                                                                                                                                                                                                                                                                                                                                                        AND status = 'active'
                                                                                                                                                                                                                                                                                                                                                                                                                                                            RETURNING * INTO v_cycle;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                IF NOT FOUND THEN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                        RAISE EXCEPTION '周期封存失败';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                            END IF;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                RETURN v_cycle;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                END;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                $function$;

REVOKE ALL ON FUNCTION tradego_private.archive_trading_cycle(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION tradego_private.archive_trading_cycle(uuid) TO service_role;

GRANT EXECUTE ON FUNCTION tradego_private.archive_trading_cycle(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.switch_trading_cycle(p_cycle_id uuid, p_capital_mode text, p_initial_capital numeric DEFAULT NULL::numeric, p_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
                DECLARE
                    v_user_id uuid;
                        v_old public.trading_cycles%ROWTYPE;
                            v_new public.trading_cycles%ROWTYPE;
                            BEGIN
                                v_user_id := auth.uid();

                                    IF v_user_id IS NULL THEN
                                            RAISE EXCEPTION '请先登录';
                                                END IF;

                                                    IF p_cycle_id IS NULL THEN
                                                            RAISE EXCEPTION '必须指定当前交易周期';
                                                                END IF;

                                                                    IF p_capital_mode IS NULL
                                                                           OR p_capital_mode NOT IN ('carry', 'reset')
                                                                               THEN
                                                                                       RAISE EXCEPTION '无效的初始资金来源';
                                                                                           END IF;

                                                                                               IF p_capital_mode = 'reset'
                                                                                                      AND p_initial_capital IS NULL
                                                                                                          THEN
                                                                                                                  RAISE EXCEPTION '请输入初始资金';
                                                                                                                      END IF;

                                                                                                                          IF p_capital_mode = 'carry'
                                                                                                                                 AND p_initial_capital IS NOT NULL
                                                                                                                                     THEN
                                                                                                                                             RAISE EXCEPTION '承接资金时不能手动指定初始资金';
                                                                                                                                                 END IF;

                                                                                                                                                     SELECT * INTO v_old
                                                                                                                                                         FROM public.archive_trading_cycle(p_cycle_id);

                                                                                                                                                             SELECT * INTO v_new
                                                                                                                                                                 FROM public.create_trading_cycle(
                                                                                                                                                                         v_old.account_id,
                                                                                                                                                                                 p_capital_mode,
                                                                                                                                                                                         p_initial_capital,
                                                                                                                                                                                                 NULL,
                                                                                                                                                                                                         p_name
                                                                                                                                                                                                             );

                                                                                                                                                                                                                 RETURN jsonb_build_object(
                                                                                                                                                                                                                         'success', true,
                                                                                                                                                                                                                                 'archived_cycle', to_jsonb(v_old),
                                                                                                                                                                                                                                         'new_cycle', to_jsonb(v_new)
                                                                                                                                                                                                                                             );
                                                                                                                                                                                                                                             END;
                                                                                                                                                                                                                                             $function$;

REVOKE ALL ON FUNCTION public.switch_trading_cycle(uuid, text, numeric, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.switch_trading_cycle(uuid, text, numeric, text) TO service_role;

GRANT EXECUTE ON FUNCTION public.switch_trading_cycle(uuid, text, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_trading_cycle(p_cycle_id uuid)
 RETURNS trading_cycles
 LANGUAGE sql
 SET search_path TO ''
RETURN tradego_private.archive_trading_cycle(p_cycle_id);

REVOKE ALL ON FUNCTION public.archive_trading_cycle(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.archive_trading_cycle(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_trading_cycle(p_account_id uuid, p_capital_mode text, p_initial_capital numeric DEFAULT NULL::numeric, p_trade_limit integer DEFAULT NULL::integer, p_name text DEFAULT NULL::text)
 RETURNS trading_cycles
 LANGUAGE sql
 SET search_path TO ''
RETURN tradego_private.create_trading_cycle(p_account_id, p_capital_mode, p_initial_capital, p_trade_limit, p_name);

REVOKE ALL ON FUNCTION public.create_trading_cycle(uuid, text, numeric, integer, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_trading_cycle(uuid, text, numeric, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION tradego_private.initialize_mistake_tags(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
    BEGIN
        IF p_user_id IS NULL THEN
                RAISE EXCEPTION '用户ID不能为空';
                    END IF;

                        INSERT INTO tradego_private.mistake_tag_initializations (
                                user_id
                                    ) VALUES (
                                            p_user_id
                                                )
                                                    ON CONFLICT (user_id) DO NOTHING;

                                                        IF NOT FOUND THEN
                                                                RETURN;
                                                                    END IF;

                                                                        INSERT INTO public.mistake_tags (
                                                                                user_id,name,category,is_preset,sort_order
                                                                                    )
                                                                                        SELECT p_user_id,v.name,v.category,true,v.sort_order
                                                                                            FROM (VALUES
                                                                                                    ('过早入场','入场错误',1),
                                                                                                            ('追涨杀跌','入场错误',2),
                                                                                                                    ('逆势交易','入场错误',3),
                                                                                                                            ('入场位置不佳','入场错误',4),
                                                                                                                                    ('信号确认不足','入场错误',5),
                                                                                                                                            ('过早止盈','出场错误',6),
                                                                                                                                                    ('过早止损','出场错误',7),
                                                                                                                                                            ('未及时止损','出场错误',8),
                                                                                                                                                                    ('过度持仓','出场错误',9),
                                                                                                                                                                            ('仓位过大','风险管理',10),
                                                                                                                                                                                    ('擅自扩大止损','风险管理',11),
                                                                                                                                                                                            ('违反风险规则','风险管理',12),
                                                                                                                                                                                                    ('违反交易计划','交易纪律',13),
                                                                                                                                                                                                            ('冲动交易','交易纪律',14),
                                                                                                                                                                                                                    ('过度交易','交易纪律',15),
                                                                                                                                                                                                                            ('报复性交易','交易纪律',16),
                                                                                                                                                                                                                                    ('恐惧交易','交易心理',17),
                                                                                                                                                                                                                                            ('贪婪交易','交易心理',18),
                                                                                                                                                                                                                                                    ('FOMO交易','交易心理',19),
                                                                                                                                                                                                                                                            ('情绪化交易','交易心理',20)
                                                                                                                                                                                                                                                                ) AS v(name,category,sort_order)
                                                                                                                                                                                                                                                                    ON CONFLICT (user_id,lower(name))
                                                                                                                                                                                                                                                                        DO NOTHING;
                                                                                                                                                                                                                                                                        END;
                                                                                                                                                                                                                                                                        $function$;

REVOKE ALL ON FUNCTION tradego_private.initialize_mistake_tags(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION tradego_private.enforce_trade_mistake_tag_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_row public.trade_mistake_tags%ROWTYPE;
        v_trade public.trades%ROWTYPE;
            v_status text;
                v_active boolean;
                BEGIN
                    IF TG_OP='UPDATE' THEN
                            RAISE EXCEPTION '禁止直接修改标签关联';
                                END IF;

                                    IF TG_OP='DELETE' THEN
                                            v_row := OLD;
                                                ELSE
                                                        v_row := NEW;
                                                            END IF;

                                                                IF auth.uid() IS NULL
                                                                    OR auth.uid() IS DISTINCT FROM v_row.user_id THEN
                                                                            RAISE EXCEPTION '无权操作该标签关联';
                                                                                END IF;

                                                                                    SELECT * INTO v_trade
                                                                                        FROM public.trades
                                                                                            WHERE id=v_row.trade_id
                                                                                                AND user_id=v_row.user_id
                                                                                                    FOR UPDATE;

                                                                                                        IF NOT FOUND THEN
                                                                                                                IF TG_OP='DELETE' THEN
                                                                                                                            RETURN OLD;
                                                                                                                                    END IF;
                                                                                                                                            RAISE EXCEPTION '交易不存在或归属错误';
                                                                                                                                                END IF;

                                                                                                                                                    IF v_trade.deleted_at IS NOT NULL THEN
                                                                                                                                                            RAISE EXCEPTION '回收站交易不能修改标签';
                                                                                                                                                                END IF;

                                                                                                                                                                    SELECT status INTO v_status
                                                                                                                                                                        FROM public.trading_cycles
                                                                                                                                                                            WHERE id=v_trade.cycle_id
                                                                                                                                                                                AND user_id=v_row.user_id
                                                                                                                                                                                    AND account_id=v_trade.account_id
                                                                                                                                                                                        FOR UPDATE;

                                                                                                                                                                                            IF NOT FOUND
                                                                                                                                                                                                OR v_status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                                        RAISE EXCEPTION '非活跃周期不能修改交易标签';
                                                                                                                                                                                                            END IF;

                                                                                                                                                                                                                IF TG_OP='DELETE' THEN
                                                                                                                                                                                                                        RETURN OLD;
                                                                                                                                                                                                                            END IF;

                                                                                                                                                                                                                                SELECT is_active INTO v_active
                                                                                                                                                                                                                                    FROM public.mistake_tags
                                                                                                                                                                                                                                        WHERE id=v_row.tag_id
                                                                                                                                                                                                                                            AND user_id=v_row.user_id
                                                                                                                                                                                                                                                FOR SHARE;

                                                                                                                                                                                                                                                    IF NOT FOUND THEN
                                                                                                                                                                                                                                                            RAISE EXCEPTION '标签不存在或归属错误';
                                                                                                                                                                                                                                                                END IF;

                                                                                                                                                                                                                                                                    IF v_active IS DISTINCT FROM true THEN
                                                                                                                                                                                                                                                                            RAISE EXCEPTION '停用标签不能新增关联';
                                                                                                                                                                                                                                                                                END IF;

                                                                                                                                                                                                                                                                                    RETURN NEW;
                                                                                                                                                                                                                                                                                    END;
                                                                                                                                                                                                                                                                                    $function$;

REVOKE ALL ON FUNCTION tradego_private.enforce_trade_mistake_tag_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

CREATE TRIGGER cash_transactions_cycle_guard BEFORE INSERT OR DELETE OR UPDATE ON public.cash_transactions FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_cycle_cash_transaction();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.cash_transactions FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.mistake_tags FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER tg_touch_profile BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION tg_touch_profile();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.strategies FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.symbols FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.trade_images FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER trade_mistake_tags_guard BEFORE INSERT OR DELETE OR UPDATE ON public.trade_mistake_tags FOR EACH ROW EXECUTE FUNCTION tradego_private.enforce_trade_mistake_tag_guard();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.trade_stop_history FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.trades FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

CREATE TRIGGER trades_enforce_cycle_limit BEFORE INSERT OR DELETE OR UPDATE ON public.trades FOR EACH ROW EXECUTE FUNCTION tradego_private.enforce_trade_cycle_limit();

CREATE TRIGGER trading_cycles_mutation_guard BEFORE DELETE OR UPDATE ON public.trading_cycles FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_trading_cycle_mutations();

CREATE TRIGGER tg_bump_version BEFORE UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION tradego_private.tg_bump_version();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('trade-images', 'trade-images', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']);

CREATE POLICY "accounts_delete_own" ON public."accounts" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "accounts_insert_own" ON public."accounts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "accounts_select_own" ON public."accounts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "accounts_update_own" ON public."accounts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "cash_transactions_delete_own" ON public."cash_transactions" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "cash_transactions_insert_own" ON public."cash_transactions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "cash_transactions_select_own" ON public."cash_transactions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "cash_transactions_update_own" ON public."cash_transactions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "mistake_tags_insert_own" ON public."mistake_tags" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((( SELECT auth.uid() AS uid) = user_id) AND (is_preset = false)));

CREATE POLICY "mistake_tags_select_own" ON public."mistake_tags" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "mistake_tags_update_own" ON public."mistake_tags" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "profiles_insert_own" ON public."profiles" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "profiles_select_own" ON public."profiles" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "profiles_update_own" ON public."profiles" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = id)) WITH CHECK ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "strategies_delete_own" ON public."strategies" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "strategies_insert_own" ON public."strategies" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "strategies_select_own" ON public."strategies" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "strategies_update_own" ON public."strategies" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "symbols_delete_own" ON public."symbols" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "symbols_insert_own" ON public."symbols" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "symbols_select_own" ON public."symbols" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "symbols_update_own" ON public."symbols" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_images_delete_own" ON public."trade_images" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_images_insert_own" ON public."trade_images" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_images_select_own" ON public."trade_images" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_images_update_own" ON public."trade_images" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_mistake_tags_delete_own" ON public."trade_mistake_tags" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_mistake_tags_insert_own" ON public."trade_mistake_tags" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_mistake_tags_select_own" ON public."trade_mistake_tags" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_stop_history_delete_own" ON public."trade_stop_history" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_stop_history_insert_own" ON public."trade_stop_history" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_stop_history_select_own" ON public."trade_stop_history" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trade_stop_history_update_own" ON public."trade_stop_history" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trades_delete_own" ON public."trades" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trades_insert_own" ON public."trades" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trades_select_own" ON public."trades" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trades_update_own" ON public."trades" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "trading_cycles_select_own" ON public."trading_cycles" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "user_settings_delete_own" ON public."user_settings" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "user_settings_insert_own" ON public."user_settings" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "user_settings_select_own" ON public."user_settings" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "user_settings_update_own" ON public."user_settings" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "tradego_images_delete" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((bucket_id = 'trade-images'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));

CREATE POLICY "tradego_images_insert" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((bucket_id = 'trade-images'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));

CREATE POLICY "tradego_images_select" ON storage."objects" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((bucket_id = 'trade-images'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));

CREATE POLICY "tradego_images_update" ON storage."objects" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((bucket_id = 'trade-images'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text))) WITH CHECK (((bucket_id = 'trade-images'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));

COMMIT;

