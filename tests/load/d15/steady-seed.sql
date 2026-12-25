whenever sqlerror exit failure rollback
alter session set container=FREEPDB1;
declare
 spot varchar2(36):=regexp_replace(lower(rawtohex(sys_guid())),'(.{8})(.{4})(.{4})(.{4})(.{12})','\1-\2-\3-\4-\5');
 campaign varchar2(36);
 stamp number;
begin
 select round((cast(sys_extract_utc(systimestamp) as date)-date '1970-01-01')*86400000) into stamp from dual;
 insert into pp_demo.house_spot(id,video) values (spot,empty_blob());
 for p in (select column_value placement from table(sys.odcivarchar2list('pre-roll','mid-roll','post-roll'))) loop
  campaign:=regexp_replace(lower(rawtohex(sys_guid())),'(.{8})(.{4})(.{4})(.{4})(.{12})','\1-\2-\3-\4-\5');
  insert into pp_demo.house_campaign(id,version,author_id) values(campaign,1,'author');
  insert into pp_demo.house_revision(campaign_id,version,spot_id,name,publisher,placement,category,content,start_ms,end_ms,priority,cpm,budget,daily,pace,cap,url,status,actor_id,updated_ms)
  values(campaign,1,spot,'Synthetic','PP Stream',p.placement,'science','orbita',stamp-60000,stamp+86400000,10,2000,10000000000,10000000000,'fast',2,'https://pp.example/test','running','author',stamp);
 end loop;
 commit;
end;
/
begin
 for t in (select table_name from dba_tables where owner='PP_DEMO' and table_name in ('HOUSE_CAMPAIGN','HOUSE_REVISION')) loop
  dbms_stats.gather_table_stats('PP_DEMO',t.table_name,cascade=>true,no_invalidate=>false);
 end loop;
end;
/
