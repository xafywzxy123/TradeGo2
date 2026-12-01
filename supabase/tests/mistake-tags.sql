do $$
declare
  fixture_user uuid := gen_random_uuid();
  tag_id uuid;
  initialization_time timestamptz;
begin
  begin
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    values(fixture_user,fixture_user::text || '@example.invalid','{}','{}');

    perform tradego_private.initialize_mistake_tags(fixture_user);
    select id into strict tag_id from public.mistake_tags where user_id=fixture_user and name='过早入场';
    select initialized_at into strict initialization_time from tradego_private.mistake_tag_initializations where user_id=fixture_user;
    if (select count(*) from public.mistake_tags where user_id=fixture_user and is_preset) <> 20 then
      raise exception 'Expected 20 presets after initialization';
    end if;
    perform tradego_private.initialize_mistake_tags(fixture_user);
    update public.mistake_tags set name='测试改名', is_active=false where id=tag_id;
    perform tradego_private.initialize_mistake_tags(fixture_user);
    if (select count(*) from public.mistake_tags where user_id=fixture_user) <> 20
       or not exists(select 1 from public.mistake_tags where id=tag_id and name='测试改名' and not is_active and version=2)
       or exists(select 1 from public.mistake_tags where user_id=fixture_user and name='过早入场')
       or not exists(select 1 from tradego_private.mistake_tag_initializations where user_id=fixture_user and initialized_at=initialization_time)
    then
      raise exception 'Repeated initialization changed presets or marker';
    end if;
    raise sqlstate 'TG001';
  exception when sqlstate 'TG001' then null;
  end;
  if exists(select 1 from auth.users where id=fixture_user)
     or exists(select 1 from public.mistake_tags where user_id=fixture_user)
     or exists(select 1 from tradego_private.mistake_tag_initializations where user_id=fixture_user)
  then
    raise exception 'Test fixture rollback failed';
  end if;
end $$;
select 'PASS: repeat initialization and fixture rollback' as result;

do $$
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  account_key uuid;
  cycle_key uuid;
  trade_key uuid;
  active_tag uuid;
  inactive_tag uuid;
  other_tag uuid;
  archived public.trading_cycles;
begin
  begin
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    select u,u::text || '@example.invalid','{}'::jsonb,'{}'::jsonb from unnest(array[owner_id,other_id]) u;
    select id into strict account_key from public.accounts where user_id=owner_id and is_default;
    select id into strict active_tag from public.mistake_tags where user_id=owner_id and sort_order=1;
    select id into strict inactive_tag from public.mistake_tags where user_id=owner_id and sort_order=2;
    select id into strict other_tag from public.mistake_tags where user_id=other_id and sort_order=1;
    perform set_config('request.jwt.claim.sub',owner_id::text,true);
    set local role authenticated;
    select id into strict cycle_key from public.create_trading_cycle(account_key,'reset',100);
    insert into public.trades(account_id,cycle_id,symbol_code,direction,final_net_pnl)
    values(account_key,cycle_key,'XAUUSD','long',5) returning id into trade_key;
    update public.mistake_tags set is_active=false where id=inactive_tag;
    insert into public.trade_mistake_tags(trade_id,tag_id) values(trade_key,active_tag);
    delete from public.trade_mistake_tags where trade_id=trade_key and tag_id=active_tag;
    if not found then raise exception 'Owner could not unlink active tag'; end if;
    insert into public.trade_mistake_tags(trade_id,tag_id) values(trade_key,active_tag);
    begin
      insert into public.trade_mistake_tags(trade_id,tag_id) values(trade_key,inactive_tag);
      raise exception 'Inactive tag unexpectedly accepted';
    exception when raise_exception then
      if sqlerrm <> '停用标签不能新增关联' then raise; end if;
    end;
    begin
      insert into public.trade_mistake_tags(trade_id,tag_id) values(trade_key,other_tag);
      raise exception 'Cross-account tag unexpectedly accepted';
    exception when raise_exception then
      if sqlerrm <> '标签不存在或归属错误' then raise; end if;
    end;
    update public.trades set deleted_at=now() where id=trade_key;
    if not found then raise exception 'Fixture trade could not enter recycle bin'; end if;
    begin
      delete from public.trade_mistake_tags where trade_id=trade_key and tag_id=active_tag;
      raise exception 'Recycled trade tag unexpectedly unlinked';
    exception when raise_exception then
      if sqlerrm <> '回收站交易不能修改标签' then raise; end if;
    end;
    update public.trades set deleted_at=null where id=trade_key;
    if not found then raise exception 'Fixture trade could not be restored'; end if;
    perform set_config('request.jwt.claim.sub',other_id::text,true);
    if exists(select 1 from public.trade_mistake_tags where trade_id=trade_key) or exists(select 1 from public.mistake_tags where id=active_tag) then
      raise exception 'Cross-account read leaked tags';
    end if;
    delete from public.trade_mistake_tags where trade_id=trade_key and tag_id=active_tag;
    if found then raise exception 'Cross-account delete modified links'; end if;
    perform set_config('request.jwt.claim.sub',owner_id::text,true);
    select * into strict archived from public.archive_trading_cycle(cycle_key);
    if archived.status <> 'archived' or archived.ending_capital is distinct from 105 then
      raise exception 'Unexpected archive result';
    end if;
    begin
      delete from public.trade_mistake_tags where trade_id=trade_key and tag_id=active_tag;
      raise exception 'Archived tag unexpectedly unlinked';
    exception when raise_exception then
      if sqlerrm <> '非活跃周期不能修改交易标签' then raise; end if;
    end;
    begin
      insert into public.trade_mistake_tags(trade_id,tag_id) values(trade_key,inactive_tag);
      raise exception 'Archived tag unexpectedly linked';
    exception when raise_exception then
      if sqlerrm <> '非活跃周期不能修改交易标签' then raise; end if;
    end;
    raise sqlstate 'TG002';
  exception when sqlstate 'TG002' then null;
  end;
  if exists(select 1 from auth.users where id in (owner_id,other_id))
     or exists(select 1 from public.trades where id=trade_key)
     or exists(select 1 from public.trade_mistake_tags where trade_id=trade_key)
  then raise exception 'Fixture rollback failed'; end if;
end $$;
select 'PASS: tag ownership, active/recycled/archived trade safeguards, archive balance and rollback' as result;
