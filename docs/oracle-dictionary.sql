select t.table_name, c.column_name, c.data_type, c.nullable
from user_tables t join user_tab_columns c on c.table_name=t.table_name
where t.nested='NO' and t.secondary='N'
order by t.table_name, c.column_id;

select c.table_name, c.constraint_name, c.constraint_type, k.position,
       k.column_name, p.table_name parent_table, p.column_name parent_column,
       c.status, c.validated
from user_constraints c
join user_cons_columns k on k.constraint_name=c.constraint_name
left join user_cons_columns p on c.r_owner=user
  and p.constraint_name=c.r_constraint_name and p.position=k.position
where c.constraint_type in ('P','U','R')
order by c.table_name,c.constraint_name,k.position;

select table_name,index_name,column_position,column_name
from user_ind_columns order by table_name,index_name,column_position;

select table_name,index_name,column_position,column_expression
from user_ind_expressions order by table_name,index_name,column_position;
