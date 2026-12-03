#!/usr/bin/env bash
set -euo pipefail

# Use only the disposable database created by the CI workflow.
: "${PGHOST:?Set PGHOST for the isolated test stack}"
: "${PGPORT:?Set PGPORT for the isolated test stack}"
if [[ "$PGHOST" != 127.0.0.1 || "$PGPORT" != 54322 ]]; then
  echo "Expected the isolated Supabase database at 127.0.0.1:54322." >&2
  exit 1
fi

psql_args=(-X -v ON_ERROR_STOP=1)
test "$(psql "${psql_args[@]}" -At -c "select to_regclass('public.trades') is null")" = t
test "$(psql "${psql_args[@]}" -At -c "select current_setting('server_version_num')::int between 170000 and 179999")" = t

run_test() {
  echo "Verify $1"
  psql "${psql_args[@]}" -f "supabase/tests/$1.sql"
}

verify_before_session_enforcement() {
  # These fixtures exercise the original owner policies and set only the JWT sub.
  for test_name in release-security-gates trading-cycles cash-transactions mistake-tags review-settings trade-image-metadata storage-policies report-storage post-legacy-strategy-regression trade-review-fields trade-stop-history legacy-cleanup-data-gates restrict-direct-hard-delete retired-sessions-regression session-inspection-phase-a-regression; do
    run_test "$test_name"
  done
}

phase_b=20261202130841_enforce_tradego_session_access.sql
phase_c=20261202131434_install_disabled_trade_cleanup_lifecycle.sql
phase_d=20261202133101_enable_sql_only_health_cron.sql
for migration in "$phase_b" "$phase_c" "$phase_d"; do
  test -f "supabase/migrations/$migration"
done

for migration in supabase/migrations/*.sql; do
  name="${migration##*/}"
  if [[ "$name" == "$phase_b" ]]; then
    verify_before_session_enforcement
  fi

  if [[ "$name" == *_backtest_and_live_journals.sql ]]; then
    run_test backtest-live-upgrade
  fi

  echo "Replay $migration"
  if [[ "$name" == 20261201143500_tradego2_baseline.sql ]]; then
    # The captured baseline includes its own BEGIN and COMMIT.
    psql "${psql_args[@]}" -f "$migration"
  else
    psql "${psql_args[@]}" --single-transaction -f "$migration"
  fi

  case "$name" in
    "$phase_b") run_test session-access-phase-b-regression ;;
    "$phase_c") run_test cleanup-phase-c-regression ;;
    *_backtest_and_live_journals.sql) run_test backtest-live-journals ;;
    "$phase_d")
      psql "${psql_args[@]}" -f supabase/ops/hold-health-check.sql
      run_test hold-monitoring-regression
      run_test hold-reader-role-regression
      ;;
  esac
done

test "$(psql "${psql_args[@]}" -At -c "select count(*) from auth.users")" = 0
test "$(psql "${psql_args[@]}" -At -c 'select enabled from tradego_session_api.cleanup_control where singleton')" = f
echo "PASS: all formal migrations and regressions replayed in database order"
