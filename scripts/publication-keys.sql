whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
-- SYS in FREEPDB1, with writers stopped. Run before editorial/publication.
-- Oracle commits DDL. Each step is restartable, including missing PK/FK.
declare
  procedure ddl(t varchar2, action_sql varchar2) is
  begin
    execute immediate 'alter table PP_STREAM.' || t || ' ' || action_sql;
  end;

  function present(t varchar2) return boolean is
    n number;
  begin
    select count(*) into n from dba_tables where owner='PP_STREAM' and table_name=t;
    return n=1;
  end;

  procedure ensure_check(t varchar2, label varchar2, predicate varchar2) is
    n number;
  begin
    if not present(t) then return; end if;
    select count(*) into n from dba_constraints where owner='PP_STREAM'
      and table_name=t and constraint_name=label;
    if n=0 then ddl(t,'add constraint '||label||' check ('||predicate||')'); end if;
  end;

  procedure ensure_key(t varchar2, kind varchar2, old_cols varchar2, parent_table varchar2 default null) is
    cols varchar2(100) := 'PUBLISHER_ID,'||old_cols;
  begin
    if not present(t) then return; end if;
    for k in (
      select c.constraint_name, listagg(a.column_name,',') within group(order by a.position) col_list
      from dba_constraints c join dba_cons_columns a
        on a.owner=c.owner and a.constraint_name=c.constraint_name
      left join dba_constraints p on p.owner=c.r_owner and p.constraint_name=c.r_constraint_name
      where c.owner='PP_STREAM' and c.table_name=t and c.constraint_type=kind
        and (kind='P' or (p.owner='PP_STREAM' and p.table_name=parent_table))
      group by c.constraint_name
    ) loop
      if k.col_list=cols then return; end if;
      if k.col_list=old_cols then
        ddl(t,'drop constraint '||dbms_assert.enquote_name(k.constraint_name,false));
      end if;
    end loop;
    if kind='P' then
      ddl(t,'add primary key ('||cols||')');
    else
      ddl(t,'add foreign key ('||cols||') references PP_STREAM.'||parent_table||'('||cols||')');
    end if;
  end;
begin
  ensure_check('MEDIA_GATE','MEDIA_GATE_FLAGS_CK',
    'avod in (0,1) and tech_ok in (0,1) and legal_ok in (0,1) and editor_ok in (0,1)');
  ensure_check('MEDIA_REVIEW_LOG','MEDIA_REVIEW_FLAG_CK','approved in (0,1)');

  for t in (select table_name from dba_tables where owner='PP_STREAM'
    and table_name in ('MEDIA_COPY','MEDIA_REVIEW_LOG','MEDIA_RELEASE','MEDIA_RELEASE_LOG')
    minus select table_name from dba_tab_columns where owner='PP_STREAM' and column_name='PUBLISHER_ID')
  loop
    ddl(t.table_name,q'[add (publisher_id varchar2(64) default 'pp' not null)]');
  end loop;

  -- Drop only the four legacy child references before changing parent keys.
  for fk in (
    select c.table_name,c.constraint_name
    from dba_constraints c join dba_constraints p
      on p.owner=c.r_owner and p.constraint_name=c.r_constraint_name
    join dba_cons_columns a on a.owner=c.owner and a.constraint_name=c.constraint_name
    where c.owner='PP_STREAM' and p.owner='PP_STREAM' and c.constraint_type='R'
      and ((c.table_name in ('MEDIA_REVIEW_LOG','MEDIA_COPY') and p.table_name='MEDIA_GATE')
        or (c.table_name in ('MEDIA_RELEASE','MEDIA_RELEASE_LOG') and p.table_name='MEDIA_COPY'))
    group by c.table_name,c.constraint_name
    having listagg(a.column_name,',') within group(order by a.position)='TITLE_ID,REVISION_NO'
  ) loop
    ddl(fk.table_name,'drop constraint '||dbms_assert.enquote_name(fk.constraint_name,false));
  end loop;

  ensure_key('MEDIA_GATE','P','TITLE_ID,REVISION_NO');
  ensure_key('MEDIA_COPY','P','TITLE_ID,REVISION_NO');
  ensure_key('MEDIA_RELEASE','P','TITLE_ID');
  ensure_key('MEDIA_COPY','R','TITLE_ID,REVISION_NO','MEDIA_GATE');
  ensure_key('MEDIA_REVIEW_LOG','R','TITLE_ID,REVISION_NO','MEDIA_GATE');
  ensure_key('MEDIA_RELEASE','R','TITLE_ID,REVISION_NO','MEDIA_COPY');
  ensure_key('MEDIA_RELEASE_LOG','R','TITLE_ID,REVISION_NO','MEDIA_COPY');

  -- Only lift the pp restriction once every reference includes publisher_id.
  for ck in (select constraint_name from dba_constraints
    where owner='PP_STREAM' and table_name='MEDIA_GATE' and constraint_type='C'
      and lower(replace(replace(search_condition_vc,' '),'"'))='publisher_id=''pp''')
  loop
    ddl('MEDIA_GATE','drop constraint '||dbms_assert.enquote_name(ck.constraint_name,false));
  end loop;
end;
/
exit success
