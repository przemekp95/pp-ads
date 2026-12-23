-- Maintenance after bulk import, as the schema owner in a dedicated session.
-- Statistics collection commits. Never call it in a request transaction.
begin
  dbms_stats.gather_table_stats(user, 'AD_HOLD',
    cascade => true, no_invalidate => false);
  dbms_stats.gather_table_stats(user, 'AD_SETTLEMENT',
    cascade => true, no_invalidate => false);
end;
/
