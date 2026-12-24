whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
-- Only increase the original 2 MiB demo quota, never shrink a custom quota.
declare
  bytes_limit number;
begin
  select max(max_bytes) into bytes_limit from dba_ts_quotas where username='PP_STREAM' and tablespace_name='USERS';
  if bytes_limit=2097152 then execute immediate 'alter user PP_STREAM quota 256M on USERS'; end if;
end;
/
create table if not exists PP_STREAM.media_role (
 principal varchar2(24) primary key,
 enabled number(1) not null check(enabled in (0,1)),
 revision number not null
) tablespace USERS;
merge into PP_STREAM.media_role r using (select 'operator' principal from dual) d
on(r.principal=d.principal) when not matched then insert values(d.principal,0,0);
create table if not exists PP_STREAM.media_role_audit (
 revision number not null, actor varchar2(24) not null,
 principal varchar2(24) not null,enabled number(1) not null,
 changed_utc timestamp default sys_extract_utc(systimestamp) not null,
 constraint media_role_audit_pk primary key(principal,revision)
) tablespace USERS;
create table if not exists PP_STREAM.media_ingest (
 ingest_id varchar2(36) primary key, actor varchar2(24) not null,
 role_revision number not null, digest varchar2(64) not null,
 expected_digest varchar2(64) not null, verdict varchar2(12) not null check(verdict in ('accepted','quarantine')),
 reason varchar2(40) not null,duration_ms number, source_data blob not null,
 created_utc timestamp default sys_extract_utc(systimestamp) not null
) tablespace USERS lob(source_data) store as (tablespace USERS);
-- Upgrade legacy revision-only keys. Validate before replacing the PK.
declare
  key_columns varchar2(4000);
  n number;
begin
  select count(*) into n from dba_constraints
    where owner='PP_STREAM' and constraint_name='MEDIA_ROLE_AUDIT_ROLE_FK';
  if n=0 then
    execute immediate 'alter table PP_STREAM.media_role_audit add (
      constraint media_role_audit_role_fk foreign key(principal) references PP_STREAM.media_role(principal),
      constraint media_role_audit_enabled_ck check(enabled in (0,1)))';
  end if;
  select listagg(k.column_name,',') within group(order by k.position) into key_columns
    from dba_constraints c join dba_cons_columns k
      on k.owner=c.owner and k.constraint_name=c.constraint_name
    where c.owner='PP_STREAM' and c.table_name='MEDIA_ROLE_AUDIT' and c.constraint_type='P';
  if key_columns='REVISION' then
    execute immediate 'create unique index if not exists PP_STREAM.media_role_audit_pk on PP_STREAM.media_role_audit(principal,revision) tablespace USERS';
    execute immediate 'alter table PP_STREAM.media_role_audit drop primary key';
    key_columns:=null;
  end if;
  if key_columns is null then
    execute immediate 'alter table PP_STREAM.media_role_audit add constraint media_role_audit_pk primary key(principal,revision)';
  elsif key_columns<>'PRINCIPAL,REVISION' then
    raise_application_error(-20001,'Unexpected MEDIA_ROLE_AUDIT key');
  end if;

  -- Revision zero denotes non-role access (admin or synthetic fixture).
  -- An operator must always identify an audited revision.
  select count(*) into n from dba_tab_cols
    where owner='PP_STREAM' and table_name='MEDIA_INGEST' and column_name='ROLE_PRINCIPAL';
  if n=0 then
    execute immediate q'[alter table PP_STREAM.media_ingest add (
      role_principal generated always as
        (case when actor='operator' or role_revision<>0 then actor end) virtual)]';
  end if;
  select count(*) into n from dba_constraints
    where owner='PP_STREAM' and constraint_name='MEDIA_INGEST_ROLE_FK';
  if n=0 then
    execute immediate 'alter table PP_STREAM.media_ingest add constraint media_ingest_role_fk
      foreign key(role_principal,role_revision) references PP_STREAM.media_role_audit(principal,revision)';
  end if;
end;
/
exit success
