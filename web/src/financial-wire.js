// PostgREST vertical projection casts exact monetary numeric values to text
// before JSON serialization. Keep RLS and filters on the original columns.
// Explicit projections avoid duplicate keys from "*,amount::text".
export const financialColumns=Object.freeze({
  "accounts": "id,name,initial_capital::text,version",
  "cycles": "id,user_id,account_id,cycle_number,name,initial_capital::text,capital_mode,previous_cycle_id,status,started_at,archived_at,version,created_at,updated_at,ending_capital::text,ending_capital_at",
  "trades": "id,user_id,account_id,symbol_code,direction,opened_at,closed_at,status,final_net_pnl::text,currency,open_price,close_price,quantity,quantity_unit,initial_stop_price,final_stop_price,initial_risk_amount::text,initial_risk_pct,planned_rr,r_multiple::text,timeframe,entry_reason,exit_reason,trade_plan,emotion_before,emotion_after,followed_plan,violated_discipline,early_exit,impulsive,chased,broke_stop_rule,emotion_affected,mistake_tags,review_notes,review_status,version,created_at,updated_at,deleted_at,cycle_id,trade_strategies(strategy_id),trade_mistake_tags(tag_id)",
  "cash": "id,user_id,account_id,type,amount::text,occurred_at,note,version,created_at,updated_at,deleted_at,cycle_id"
});
