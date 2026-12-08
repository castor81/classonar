-- CLASSonar v0.12 (2026-12-08) – szöveges üzenetváltás a szerkesztők és a rendszergazda (master) között
-- Csak szöveg (legfeljebb 1000 karakter). Csak szerkesztői jegy és master jegy használhatja; a hallgatók nem.
-- Megőrzés: 90 nap. Kizárólag cs_ előtagú objektumokat érint.

create table public.cs_chat_messages (
  id          bigint generated always as identity primary key,
  editor_id   uuid not null references public.cs_editors(id) on delete cascade,
  from_admin  boolean not null,
  body        text not null check (char_length(body) between 1 and 1000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  notify      boolean not null default false,   -- a rendszergazdát értesíteni kell erről az üzenetről
  notified_at timestamptz                       -- az értesítő e-mail kiküldésének ideje
);
create index cs_chat_thread_idx on public.cs_chat_messages(editor_id, id);
create index cs_chat_created_idx on public.cs_chat_messages(created_at);
alter table public.cs_chat_messages enable row level security;
revoke all on table public.cs_chat_messages from anon, authenticated;

-- 90 napnál régebbi üzenetek törlése (küldéskor és listázáskor lefut)
create function cs_private.chat_purge() returns void
language sql security definer set search_path = public, extensions as $$
  delete from cs_chat_messages where created_at < now() - interval '90 days';
$$;

create function cs_private.chat_json(m cs_chat_messages) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('id', m.id, 'fromAdmin', m.from_admin, 'body', m.body, 'at', m.created_at, 'readAt', m.read_at)
$$;

-- küldés: szerkesztő a saját szálába ír; a master a megadott szerkesztőnek (p_editor)
create function public.cs_chat_send(p_token text, p_body text, p_editor uuid default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_body text := btrim(coalesce(p_body, '')); v_master boolean := cs_private.is_master(p_token);
  v_ed uuid; m cs_chat_messages; v_first boolean := false; v_user text;
begin
  if v_master then
    select id, username into v_ed, v_user from cs_editors where id = p_editor;
    if v_ed is null then return cs_private.err('nocode', 'Nincs ilyen szerkesztő.'); end if;
  else
    v_ed := cs_private.editor_of(p_token);
    if v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  end if;
  if char_length(v_body) = 0 then return cs_private.err('input', 'Írj üzenetet.'); end if;
  if char_length(v_body) > 1000 then return cs_private.err('input', 'Legfeljebb 1000 karakter küldhető.'); end if;
  if not v_master then
    if (select count(*) from cs_attempts where scope = 'chat:' || v_ed and at > now() - interval '10 minutes') >= 20 then
      return cs_private.err('rate', 'Túl sok üzenet. Várj néhány percet.');
    end if;
    insert into cs_attempts(scope) values ('chat:' || v_ed);
    -- csak akkor kell új értesítés, ha a rendszergazdát még nem értesítettük az olvasatlan üzenetekről
    v_first := not exists(select 1 from cs_chat_messages where editor_id = v_ed and not from_admin and read_at is null and notified_at is not null);
  end if;
  insert into cs_chat_messages(editor_id, from_admin, body, notify)
  values (v_ed, v_master, v_body, (not v_master) and v_first) returning * into m;
  perform cs_private.chat_purge();
  perform cs_private.audit(p_token, 'chat_send', null, v_user);
  return jsonb_build_object('ok', true, 'message', cs_private.chat_json(m), 'notify', m.notify);
end $$;

-- egy szál üzenetei; p_mark = true: a megtekintő oldal számára olvasottnak jelöli az érkezett üzeneteket
create function public.cs_chat_list(p_token text, p_editor uuid default null, p_mark boolean default false, p_after bigint default 0) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_master boolean := cs_private.is_master(p_token); v_ed uuid; v_name text; v_user text; v_msgs jsonb; v_unread int;
begin
  if v_master then
    select id, name, username into v_ed, v_name, v_user from cs_editors where id = p_editor;
    if v_ed is null then return cs_private.err('nocode', 'Nincs ilyen szerkesztő.'); end if;
  else
    v_ed := cs_private.editor_of(p_token);
    if v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  end if;
  perform cs_private.chat_purge();
  if p_mark then
    update cs_chat_messages set read_at = now() where editor_id = v_ed and read_at is null and from_admin = (not v_master);
  end if;
  select coalesce(jsonb_agg(cs_private.chat_json(x) order by x.id), '[]'::jsonb) into v_msgs
    from (select * from cs_chat_messages where editor_id = v_ed and id > greatest(coalesce(p_after, 0), 0) order by id desc limit 200) x;
  select count(*) into v_unread from cs_chat_messages where editor_id = v_ed and read_at is null and from_admin = (not v_master);
  return jsonb_build_object('ok', true, 'messages', v_msgs, 'unread', v_unread, 'editor', jsonb_build_object('id', v_ed, 'name', v_name, 'username', v_user));
end $$;

-- áttekintés: a master minden szerkesztőt lát az olvasatlanok számával, a szerkesztő csak a saját olvasatlanjait
create function public.cs_chat_summary(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ed uuid;
begin
  if cs_private.is_master(p_token) then
    return jsonb_build_object('ok', true, 'role', 'master',
      'unread', (select count(*) from cs_chat_messages where not from_admin and read_at is null),
      'threads', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'username', e.username, 'disabled', e.disabled,
                    'unread', coalesce(t.unread, 0), 'total', coalesce(t.total, 0), 'lastAt', t.last_at, 'snippet', t.snippet)
                    order by t.last_at desc nulls last, e.name), '[]'::jsonb)
                    from cs_editors e
                    left join lateral (
                      select count(*) filter (where not m.from_admin and m.read_at is null) as unread, count(*) as total, max(m.created_at) as last_at,
                             (select left(l.body, 80) from cs_chat_messages l where l.editor_id = e.id order by l.id desc limit 1) as snippet
                        from cs_chat_messages m where m.editor_id = e.id) t on true));
  end if;
  v_ed := cs_private.editor_of(p_token);
  if v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  return jsonb_build_object('ok', true, 'role', 'editor',
    'unread', (select count(*) from cs_chat_messages where editor_id = v_ed and from_admin and read_at is null),
    'lastAt', (select max(created_at) from cs_chat_messages where editor_id = v_ed));
end $$;

-- a master törölheti egy szerkesztővel folytatott teljes üzenetváltást
create function public.cs_chat_clear(p_token text, p_editor uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_user text; v_cnt int;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select username into v_user from cs_editors where id = p_editor;
  if v_user is null then return cs_private.err('nocode', 'Nincs ilyen szerkesztő.'); end if;
  delete from cs_chat_messages where editor_id = p_editor;
  get diagnostics v_cnt = row_count;
  perform cs_private.audit(p_token, 'chat_clear', null, v_user || ': ' || v_cnt || ' üzenet');
  return jsonb_build_object('ok', true, 'deleted', v_cnt);
end $$;

-- értesítő e-mail a rendszergazdának (az api/chat-notify.js hívja; az e-mail nem tartalmazza az üzenet szövegét)
create function public.cs_chat_notify_claim(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ed uuid := cs_private.editor_of(p_token); v_ids bigint[]; e cs_editors;
begin
  if v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  with c as (
    update cs_chat_messages set notified_at = now()
     where editor_id = v_ed and not from_admin and notify and notified_at is null and read_at is null
    returning id)
  select coalesce(array_agg(id), '{}') into v_ids from c;
  select * into e from cs_editors where id = v_ed;
  return jsonb_build_object('ok', true, 'ids', to_jsonb(v_ids), 'name', e.name, 'username', e.username,
    'unread', (select count(*) from cs_chat_messages where editor_id = v_ed and not from_admin and read_at is null));
end $$;

-- sikertelen küldés esetén az értesítés újrapróbálható
create function public.cs_chat_notify_reset(p_token text, p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ed uuid := cs_private.editor_of(p_token);
begin
  if v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  update cs_chat_messages set notified_at = null where editor_id = v_ed and id = any(coalesce(p_ids, '{}'));
  return jsonb_build_object('ok', true);
end $$;

revoke execute on all functions in schema cs_private from public, anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'cs\_chat\_%' loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
