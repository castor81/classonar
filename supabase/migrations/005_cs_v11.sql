-- CLASSonar v0.11 (2026-12-07) – hibrid jelölés (terem / távoli), műveleti napló, adatmegőrzés és törlés
-- Kizárólag cs_ előtagú objektumokat érint.

alter table public.cs_participants add column mode text check (mode in ('room','remote'));

create table public.cs_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  role       text not null,
  actor      text,
  action     text not null,
  project_id uuid,
  detail     text
);
create index cs_audit_at_idx on public.cs_audit(at desc);
alter table public.cs_audit enable row level security;
revoke all on table public.cs_audit from anon, authenticated;

-- a művelet végzőjének azonosítása a jegyből; a napló 400 napig él
create function cs_private.audit(p_token text, p_action text, p_project uuid default null, p_detail text default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t cs_tokens;
begin
  select * into t from cs_tokens where token_hash = cs_private.hash(coalesce(p_token, ''));
  insert into cs_audit(role, actor, action, project_id, detail)
  values (coalesce(t.role, 'system'), t.username, p_action, p_project, left(p_detail, 200));
  delete from cs_audit where at < now() - interval '400 days';
end $$;

create function cs_private.audit_login(p_role text, p_user text) returns void
language sql security definer set search_path = public, extensions as $$
  insert into cs_audit(role, actor, action) values (p_role, left(p_user, 80), 'login');
$$;

create or replace function public.cs_login(p_user text, p_secret text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  u text := lower(btrim(left(coalesce(p_user,''), 80))); s text := left(coalesce(p_secret,''), 200);
  ip text := cs_private.client_ip(); adm cs_admins; ed cs_editors; prj cs_projects; scope_user text;
begin
  delete from cs_attempts where at < now() - interval '24 hours';
  if u = '' or s = '' then return cs_private.err('missing', 'Töltsd ki mindkét mezőt.'); end if;
  scope_user := 'user:' || u;
  if (select count(*) from cs_attempts where scope = 'ip:' || ip and at > now() - interval '15 minutes') >= 15 then
    return cs_private.err('rate', 'Túl sok sikertelen próbálkozás. Várj 15 percet.');
  end if;

  select * into adm from cs_admins where username = u;
  if found then
    if (select count(*) from cs_attempts where scope = scope_user and at > now() - interval '15 minutes') >= 100 then
      return cs_private.err('rate', 'Túl sok sikertelen próbálkozás. Várj 15 percet.');
    end if;
    if adm.pass_hash = crypt(s, adm.pass_hash) then
      perform cs_private.audit_login('master', u);
      return jsonb_build_object('ok', true, 'role', 'master', 'user', u, 'token', cs_private.new_token('master', u, null));
    end if;
  else
    select * into ed from cs_editors where username = u;
    if found then
      if (select count(*) from cs_attempts where scope = scope_user and at > now() - interval '15 minutes') >= 20 then
        return cs_private.err('rate', 'Ehhez a felhasználóhoz túl sok hibás jelszó érkezett. Várj 15 percet.');
      end if;
      if ed.pass_hash = crypt(s, ed.pass_hash) then
        if ed.disabled or ed.valid_from > now() or (ed.valid_until is not null and ed.valid_until <= now()) then
          return cs_private.err('expired', 'A szerkesztői hozzáférés nem aktív (lejárt, még nem kezdődött el, vagy le van tiltva). Fordulj a rendszergazdához.');
        end if;
        update cs_editors set last_login = now() where id = ed.id;
        perform cs_private.audit_login('editor', ed.username);
        return jsonb_build_object('ok', true, 'role', 'editor', 'user', ed.username, 'name', ed.name, 'mustChange', ed.must_change,
          'token', cs_private.new_editor_token(ed.id, ed.username));
      end if;
    else
    select * into prj from cs_projects where code = upper(u) and not archived and pin_hash is not null;
    if found then
      if (select count(*) from cs_attempts where scope = scope_user and at > now() - interval '15 minutes') >= 20
         or (select count(*) from cs_attempts where scope = scope_user and at > now() - interval '24 hours') >= 60 then
        return cs_private.err('rate', 'Ehhez a kódhoz túl sok hibás PIN érkezett. Szólj a rendszergazdának.');
      end if;
      if prj.pin_hash = crypt(s, prj.pin_hash) then
        return jsonb_build_object('ok', true, 'role', 'teacher', 'code', prj.code, 'token', cs_private.new_token('teacher', null, prj.id));
      end if;
    else
      perform crypt(s, gen_salt('bf', 8));
    end if;
    end if;
  end if;
  insert into cs_attempts(scope) values ('ip:' || ip), (scope_user);
  return cs_private.err('bad', 'Hibás felhasználónév/kód vagy jelszó/PIN.');
end $$;

create or replace function public.cs_project_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; v_pin text := nullif(p_data->>'pin', ''); v_master boolean := cs_private.is_master(p_token); v_ed uuid := cs_private.editor_of(p_token); v_max int; v_pal jsonb;
begin
  if not v_master and v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if p_id is not null and not cs_private.can_manage(p_token, p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  v_pal := case when p_data ? 'palette' then nullif(p_data->'palette', 'null'::jsonb) else null end;
  if p_data ? 'palette' and not cs_private.valid_palette(v_pal) then return cs_private.err('input', 'Érvénytelen színpaletta.'); end if;
  if v_pin is not null and v_pin !~ '^[0-9]{4,6}$' then return cs_private.err('input', 'Az oktatói PIN 4–6 számjegy legyen.'); end if;
  if p_id is null then
    if v_pin is null then return cs_private.err('input', 'Adj meg oktatói PIN-t (4–6 számjegy).'); end if;
    if v_ed is not null then
      select max_projects into v_max from cs_editors where id = v_ed;
      if (select count(*) from cs_projects where owner_id = v_ed) >= v_max then
        return cs_private.err('quota', 'Elérted a számodra engedélyezett alprojektek számát (' || v_max || '). Törölj egy régi alprojektet, vagy kérj bővítést.');
      end if;
    end if;
    insert into cs_projects(code, title, owner_id) values (cs_private.new_code(), left(coalesce(nullif(btrim(p_data->>'title'),''), 'Új munkamenet'), 120), v_ed) returning * into p;
  else
    select * into p from cs_projects where id = p_id for update;
    if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  end if;
  begin
    update cs_projects set
      title      = coalesce(nullif(btrim(p_data->>'title'),''), title),
      group_name = coalesce(btrim(p_data->>'group'), group_name),
      warn_pct   = coalesce((p_data->>'warn')::int, warn_pct),
      alert_pct  = coalesce((p_data->>'alert')::int, alert_pct),
      min_count  = coalesce((p_data->>'min')::int, min_count),
      ttl_s      = coalesce((p_data->>'ttl')::int, ttl_s),
      hyst_pct   = coalesce((p_data->>'hyst')::int, hyst_pct),
      moderate   = coalesce((p_data->>'moderate')::boolean, moderate),
      palette    = case when p_data ? 'palette' then v_pal else palette end,
      owner_id   = case when v_master and p_data ? 'owner' then nullif(p_data->>'owner','')::uuid else owner_id end,
      pin_hash   = case when v_pin is null then pin_hash else crypt(v_pin, gen_salt('bf', 8)) end,
      updated_at = now()
    where id = p.id returning * into p;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range or foreign_key_violation then
    if p_id is null then delete from cs_projects where id = p.id; end if;
    return cs_private.err('input', 'Érvénytelen beállítás (a piros küszöb legyen nagyobb a sárgánál, a név legfeljebb 120 karakter).');
  end;
  if v_pin is not null then
    delete from cs_tokens where project_id = p.id;
    delete from cs_attempts where scope = 'user:' || lower(p.code);
  end if;
  perform cs_private.audit(p_token, case when p_id is null then 'project_create' else 'project_save' end, p.id, p.title);
  return jsonb_build_object('ok', true, 'project', cs_private.project_json(p));
end $$;

create or replace function public.cs_quizzes_save(p_token text, p_id uuid, p_quizzes jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare item jsonb; i int := 0; v_opts jsonb; v_correct int; v_body text; v_dur int; v_id uuid; keep uuid[] := '{}';
begin
  if not cs_private.is_staff(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if not cs_private.can_manage(p_token, p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if not exists(select 1 from cs_projects where id = p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if jsonb_typeof(p_quizzes) <> 'array' or jsonb_array_length(p_quizzes) > 100 then return cs_private.err('input', 'Legfeljebb 100 kérdés menthető.'); end if;
  -- először teljes ellenőrzés, hogy hibás adat esetén semmi ne változzon
  for item in select * from jsonb_array_elements(p_quizzes) loop
    i := i + 1;
    v_body := btrim(coalesce(item->>'body',''));
    if jsonb_typeof(item->'options') is distinct from 'array' then return cs_private.err('input', i || '. kérdés: hiányoznak a válaszok.'); end if;
    if char_length(v_body) not between 1 and 300 then return cs_private.err('input', i || '. kérdés: a szöveg 1–300 karakter legyen.'); end if;
    if jsonb_array_length(item->'options') not between 2 and 5
       or exists(select 1 from jsonb_array_elements_text(item->'options') o where char_length(btrim(o)) not between 1 and 120) then
      return cs_private.err('input', i || '. kérdés: 2–5 kitöltött válasz kell (egyenként legfeljebb 120 karakter).');
    end if;
    v_correct := (item->>'correct')::int;
    if v_correct is not null and (v_correct < 0 or v_correct >= jsonb_array_length(item->'options')) then
      return cs_private.err('input', i || '. kérdés: érvénytelen helyes válasz.'); end if;
    if coalesce((item->>'duration')::int, 60) not in (60,120,180) then return cs_private.err('input', i || '. kérdés: az időablak 1, 2 vagy 3 perc.'); end if;
  end loop;
  i := 0;
  for item in select * from jsonb_array_elements(p_quizzes) loop
    i := i + 1;
    v_body := btrim(item->>'body');
    select jsonb_agg(btrim(o) order by n) into v_opts from jsonb_array_elements_text(item->'options') with ordinality x(o, n);
    v_correct := (item->>'correct')::int; v_dur := coalesce((item->>'duration')::int, 60);
    v_id := null;
    update cs_quizzes set position = i, body = v_body, options = v_opts, correct = v_correct, duration_s = v_dur
     where id = nullif(item->>'id','')::uuid and project_id = p_id returning id into v_id;
    if v_id is null then
      insert into cs_quizzes(project_id, position, body, options, correct, duration_s)
      values (p_id, i, v_body, v_opts, v_correct, v_dur) returning id into v_id;
    end if;
    keep := keep || v_id;
  end loop;
  delete from cs_quizzes where project_id = p_id and not (id = any(keep));
  update cs_projects set updated_at = now() where id = p_id;
  perform cs_private.audit(p_token, 'quizzes_save', p_id, jsonb_array_length(p_quizzes) || ' kvízkérdés');
  return public.cs_project_get(p_token, p_id);
end $$;

create or replace function public.cs_polls_save(p_token text, p_id uuid, p_polls jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare item jsonb; i int := 0; v_kind text; v_body text; v_cfg jsonb; v_id uuid; keep uuid[] := '{}'; v_max int;
begin
  if not cs_private.is_staff(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if not cs_private.can_manage(p_token, p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if jsonb_typeof(p_polls) <> 'array' or jsonb_array_length(p_polls) > 50 then return cs_private.err('input', 'Legfeljebb 50 kérdés menthető.'); end if;
  for item in select * from jsonb_array_elements(p_polls) loop
    i := i + 1;
    v_kind := item->>'kind'; v_body := btrim(coalesce(item->>'body', ''));
    if v_kind not in ('cloud','scale','open','rank') then return cs_private.err('input', i || '. kérdés: ismeretlen típus.'); end if;
    if char_length(v_body) not between 1 and 200 then return cs_private.err('input', i || '. kérdés: a szöveg 1–200 karakter legyen.'); end if;
    if v_kind = 'scale' then
      v_max := coalesce((item#>>'{config,max}')::int, 5);
      if v_max not in (5, 7) or char_length(coalesce(item#>>'{config,low}', '')) > 30 or char_length(coalesce(item#>>'{config,high}', '')) > 30 then
        return cs_private.err('input', i || '. kérdés: a skála 5 vagy 7 fokú lehet, a címkék legfeljebb 30 karakteresek.'); end if;
    elsif v_kind = 'rank' then
      if jsonb_typeof(item#>'{config,items}') is distinct from 'array' or jsonb_array_length(item#>'{config,items}') not between 2 and 6
         or exists(select 1 from jsonb_array_elements_text(item#>'{config,items}') o where char_length(btrim(o)) not between 1 and 60) then
        return cs_private.err('input', i || '. kérdés: a rangsoroláshoz 2–6 elem kell (egyenként legfeljebb 60 karakter).'); end if;
    end if;
  end loop;
  i := 0;
  for item in select * from jsonb_array_elements(p_polls) loop
    i := i + 1;
    v_kind := item->>'kind'; v_body := btrim(item->>'body');
    v_cfg := case v_kind
      when 'scale' then jsonb_build_object('max', coalesce((item#>>'{config,max}')::int, 5), 'low', btrim(coalesce(item#>>'{config,low}', '')), 'high', btrim(coalesce(item#>>'{config,high}', '')))
      when 'rank' then jsonb_build_object('items', (select jsonb_agg(btrim(o) order by n) from jsonb_array_elements_text(item#>'{config,items}') with ordinality x(o, n)))
      else '{}'::jsonb end;
    v_id := null;
    update cs_polls set position = i, kind = v_kind, body = v_body, config = v_cfg
     where id = nullif(item->>'id', '')::uuid and project_id = p_id returning id into v_id;
    if v_id is null then
      insert into cs_polls(project_id, position, kind, body, config) values (p_id, i, v_kind, v_body, v_cfg) returning id into v_id;
    end if;
    keep := keep || v_id;
  end loop;
  delete from cs_polls where project_id = p_id and not (id = any(keep));
  update cs_projects set updated_at = now() where id = p_id;
  perform cs_private.audit(p_token, 'polls_save', p_id, jsonb_array_length(p_polls) || ' kérdés');
  return public.cs_project_get(p_token, p_id);
end $$;

create or replace function public.cs_project_action(p_token text, p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; n cs_projects; r uuid; v_cnt int;
begin
  if not cs_private.is_staff(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if not cs_private.can_manage(p_token, p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  select * into p from cs_projects where id = p_id for update;
  if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if p_action = 'duplicate' then
    if cs_private.editor_of(p_token) is not null and (select count(*) from cs_projects where owner_id = cs_private.editor_of(p_token)) >= (select max_projects from cs_editors where id = cs_private.editor_of(p_token)) then
      return cs_private.err('quota', 'Elérted a számodra engedélyezett alprojektek számát.');
    end if;
    insert into cs_projects(code, title, group_name, pin_hash, warn_pct, alert_pct, min_count, ttl_s, hyst_pct, moderate, palette, owner_id)
    values (cs_private.new_code(), left(p.title, 108) || ' (másolat)', p.group_name, p.pin_hash, p.warn_pct, p.alert_pct, p.min_count, p.ttl_s, p.hyst_pct, p.moderate, p.palette, case when cs_private.is_master(p_token) then p.owner_id else cs_private.editor_of(p_token) end)
    returning * into n;
    insert into cs_quizzes(project_id, position, body, options, correct, duration_s)
    select n.id, position, body, options, correct, duration_s from cs_quizzes where project_id = p.id;
    insert into cs_polls(project_id, position, kind, body, config)
    select n.id, position, kind, body, config from cs_polls where project_id = p.id;
    perform cs_private.audit(p_token, 'project_duplicate', n.id, n.title);
    return jsonb_build_object('ok', true, 'project', cs_private.project_json(n));
  elsif p_action = 'purge_runs' then
    -- a lezárt órák összesítéseinek törlése; a futó óra megmarad
    delete from cs_runs where project_id = p.id and ended_at is not null;
    get diagnostics v_cnt = row_count;
    perform cs_private.audit(p_token, 'purge_runs', p.id, p.title || ': ' || v_cnt || ' óra törölve');
    return jsonb_build_object('ok', true, 'deleted', v_cnt);
  elsif p_action = 'archive' then
    perform cs_private.audit(p_token, 'project_archive', p.id, p.title);
    for r in select id from cs_runs where project_id = p.id and ended_at is null loop perform cs_private.close_run(r); end loop;
    update cs_projects set archived = true, show_qr = false, updated_at = now() where id = p.id;
    delete from cs_tokens where project_id = p.id;
  elsif p_action = 'restore' then
    perform cs_private.audit(p_token, 'project_restore', p.id, p.title);
    update cs_projects set archived = false, updated_at = now() where id = p.id;
  elsif p_action = 'delete' then
    if not p.archived then return cs_private.err('input', 'Törölni csak archivált alprojektet lehet.'); end if;
    perform cs_private.audit(p_token, 'project_delete', p.id, p.title);
    delete from cs_projects where id = p.id;
  else
    return cs_private.err('input', 'Ismeretlen művelet.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cs_editor_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e cs_editors; v_user text; v_pw text; v_new boolean := p_id is null; v_name text := btrim(coalesce(p_data->>'name', ''));
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if v_new then
    if v_name = '' then return cs_private.err('input', 'Add meg a nevet.'); end if;
    v_user := lower(btrim(coalesce(nullif(p_data->>'username', ''), cs_private.username_from(v_name))));
    if v_user !~ '^[a-z][a-z0-9._-]{3,39}$' or v_user ~ '^[a-z2-9]{6}$' then
      return cs_private.err('input', 'A felhasználónév 4–40 karakter legyen (kisbetű, számjegy, pont, kötőjel, aláhúzás, betűvel kezdődjön), és ne legyen pontosan 6 betű/számjegy.');
    end if;
    if exists(select 1 from cs_admins where username = v_user) or exists(select 1 from cs_editors where username = v_user) then
      return cs_private.err('dup', 'Ez a felhasználónév már foglalt.');
    end if;
    v_pw := coalesce(nullif(p_data->>'password', ''), cs_private.gen_password());
    if char_length(v_pw) < 10 or v_pw !~ '[A-Za-z]' or v_pw !~ '[0-9]' then
      return cs_private.err('input', 'A jelszó legalább 10 karakter legyen, betűt és számjegyet is tartalmazzon.');
    end if;
    begin
      insert into cs_editors(username, name, email, pass_hash, valid_from, valid_until, max_projects, note)
      values (v_user, left(v_name, 80), lower(btrim(coalesce(p_data->>'email', ''))), crypt(v_pw, gen_salt('bf', 10)),
              coalesce(nullif(p_data->>'validFrom', '')::timestamptz, now()), nullif(p_data->>'validUntil', '')::timestamptz,
              coalesce((p_data->>'maxProjects')::int, 20), left(coalesce(p_data->>'note', ''), 200))
      returning * into e;
    exception when check_violation or invalid_text_representation or datetime_field_overflow then
      return cs_private.err('input', 'Érvénytelen adat (ellenőrizd az e-mail-címet és az érvényességi időszakot).');
    end;
    perform cs_private.audit(p_token, 'editor_create', null, e.username);
    return jsonb_build_object('ok', true, 'editor', cs_private.editor_json(e), 'password', v_pw);
  end if;
  select * into e from cs_editors where id = p_id for update;
  if not found then return cs_private.err('nocode', 'A szerkesztő nem található.'); end if;
  begin
    update cs_editors set
      name = coalesce(nullif(v_name, ''), name),
      email = coalesce(nullif(lower(btrim(p_data->>'email')), ''), email),
      valid_from = coalesce(nullif(p_data->>'validFrom', '')::timestamptz, valid_from),
      valid_until = case when p_data ? 'validUntil' then nullif(p_data->>'validUntil', '')::timestamptz else valid_until end,
      max_projects = coalesce((p_data->>'maxProjects')::int, max_projects),
      note = coalesce(left(p_data->>'note', 200), note),
      disabled = coalesce((p_data->>'disabled')::boolean, disabled),
      updated_at = now()
    where id = e.id returning * into e;
  exception when check_violation or invalid_text_representation or datetime_field_overflow then
    return cs_private.err('input', 'Érvénytelen adat (ellenőrizd az e-mail-címet és az érvényességi időszakot).');
  end;
  if e.disabled then delete from cs_tokens where editor_id = e.id; end if;
  perform cs_private.audit(p_token, 'editor_save', null, e.username);
  return jsonb_build_object('ok', true, 'editor', cs_private.editor_json(e));
end $$;

create or replace function public.cs_editor_action(p_token text, p_id uuid, p_action text, p_arg jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e cs_editors; v_pw text; v_base timestamptz;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into e from cs_editors where id = p_id for update;
  if not found then return cs_private.err('nocode', 'A szerkesztő nem található.'); end if;
  if p_action in ('reset','extend','unlimit','disable','enable','logout','delete') then perform cs_private.audit(p_token, 'editor_' || p_action, null, e.username); end if;
  if p_action = 'reset' then
    v_pw := coalesce(nullif(p_arg->>'password', ''), cs_private.gen_password());
    if char_length(v_pw) < 10 or v_pw !~ '[A-Za-z]' or v_pw !~ '[0-9]' then
      return cs_private.err('input', 'A jelszó legalább 10 karakter legyen, betűt és számjegyet is tartalmazzon.');
    end if;
    update cs_editors set pass_hash = crypt(v_pw, gen_salt('bf', 10)), must_change = true, updated_at = now() where id = e.id returning * into e;
    delete from cs_tokens where editor_id = e.id;
    delete from cs_attempts where scope in ('user:' || e.username, 'pw:' || e.username);
    return jsonb_build_object('ok', true, 'editor', cs_private.editor_json(e), 'password', v_pw);
  elsif p_action = 'extend' then
    v_base := greatest(now(), coalesce(e.valid_until, now()));
    update cs_editors set valid_until = v_base + make_interval(days => least(greatest(coalesce((p_arg->>'days')::int, 30), 1), 730)), disabled = false, updated_at = now()
     where id = e.id returning * into e;
  elsif p_action = 'unlimit' then
    update cs_editors set valid_until = null, updated_at = now() where id = e.id returning * into e;
  elsif p_action = 'disable' then
    update cs_editors set disabled = true, updated_at = now() where id = e.id returning * into e;
    delete from cs_tokens where editor_id = e.id;
  elsif p_action = 'enable' then
    update cs_editors set disabled = false, updated_at = now() where id = e.id returning * into e;
  elsif p_action = 'logout' then
    delete from cs_tokens where editor_id = e.id;
  elsif p_action = 'mailed' then
    update cs_editors set mailed_at = case when p_arg->>'status' = 'sent' then now() else mailed_at end,
           mail_status = case when p_arg->>'status' in ('sent','failed') then p_arg->>'status' end where id = e.id returning * into e;
  elsif p_action = 'delete' then
    -- az alprojektek megmaradnak (tulajdonos nélkül, a master kezeli őket)
    delete from cs_editors where id = e.id;
    return jsonb_build_object('ok', true);
  else
    return cs_private.err('input', 'Ismeretlen művelet.');
  end if;
  return jsonb_build_object('ok', true, 'editor', cs_private.editor_json(e));
end $$;

create function public.cs_audit_list(p_token text, p_limit int default 200) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  return jsonb_build_object('ok', true, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('at', x.at, 'role', x.role, 'actor', x.actor, 'action', x.action, 'detail', x.detail) order by x.at desc, x.id desc)
      from (select * from cs_audit order by at desc, id desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) x), '[]'::jsonb));
end $$;

-- régi órák összesítéseinek törlése (adatmegőrzési idő): csak master; legalább 30 nap
create function public.cs_retention_run(p_token text, p_days int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_cnt int;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if p_days is null or p_days < 30 or p_days > 3650 then return cs_private.err('input', 'A megőrzési idő 30–3650 nap lehet.'); end if;
  delete from cs_runs where ended_at is not null and ended_at < now() - make_interval(days => p_days);
  get diagnostics v_cnt = row_count;
  perform cs_private.audit(p_token, 'retention', null, v_cnt || ' óra törölve (' || p_days || ' napnál régebbi)');
  return jsonb_build_object('ok', true, 'deleted', v_cnt);
end $$;

create function public.cs_set_mode(p_code text, p_device text, p_run uuid, p_mode text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants;
begin
  if p_mode is not null and p_mode not in ('room', 'remote') then return cs_private.err('input', 'Érvénytelen érték.'); end if;
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  update cs_participants set mode = p_mode, last_seen = now() where id = q.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function cs_private.live(p_project cs_projects) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_run uuid; l cs_launches; pl cs_poll_launches; poll jsonb; st jsonb; quiz jsonb; question jsonb; res jsonb; top3 jsonb; v_more int; modes jsonb;
begin
  select id into v_run from cs_runs where project_id = p_project.id and ended_at is null;
  if v_run is null then
    return jsonb_build_object('run', null, 'connected', 0, 'low', true, 'axes', null, 'top', null, 'quiz', null, 'poll', null, 'question', null,
      'th', jsonb_build_object('warn', p_project.warn_pct, 'alert', p_project.alert_pct, 'min', p_project.min_count));
  end if;
  st := cs_private.compute(v_run);

  select * into l from cs_launches where run_id = v_run and dismissed_at is null order by started_at desc limit 1;
  if found then
    res := cs_private.launch_result(l.id);
    if l.revealed_at is not null then
      select coalesce(jsonb_agg(jsonb_build_object('num', x.num, 'score', x.total) order by x.total desc, x.num), '[]'::jsonb) into top3
        from (select q.num, sum(a.score)::int as total from cs_answers a
                join cs_participants q on q.id = a.participant_id
                join cs_launches ll on ll.id = a.launch_id
               where ll.run_id = v_run and ll.revealed_at is not null
               group by q.num having sum(a.score) > 0 order by total desc, q.num limit 3) x;
    end if;
    quiz := jsonb_build_object('id', l.id, 'body', l.body, 'options', l.options, 'duration', l.duration_s,
      'endsAt', extract(epoch from l.ends_at), 'open', l.revealed_at is null and now() < l.ends_at,
      'revealed', l.revealed_at is not null, 'counts', res->'counts', 'answered', res->'answered',
      'correct', case when l.revealed_at is not null then to_jsonb(l.correct) end, 'top', top3);
  end if;

  select * into pl from cs_poll_launches where run_id = v_run and dismissed_at is null order by started_at desc limit 1;
  if found then
    poll := jsonb_build_object('id', pl.id, 'kind', pl.kind, 'body', pl.body, 'config', pl.config,
      'open', pl.closed_at is null, 'result', cs_private.poll_result(pl.id));
  end if;

  -- moderált munkamenetben csak az oktató által kivetített kérdés jelenik meg
  select jsonb_build_object('id', id, 'num', num, 'body', body) into question
    from cs_questions where run_id = v_run and answered_at is null
     and (not p_project.moderate or shown_at is not null)
   order by shown_at desc nulls last, id limit 1;
  if question is not null then
    v_more := 0;
    if not p_project.moderate then
      select count(*) - 1 into v_more from cs_questions where run_id = v_run and answered_at is null;
    end if;
    question := question || jsonb_build_object('more', v_more);
  end if;

  select jsonb_build_object('room', count(*) filter (where mode = 'room'), 'remote', count(*) filter (where mode = 'remote'),
                            'unset', count(*) filter (where mode is null)) into modes
    from cs_participants where run_id = v_run and last_seen > now() - interval '20 seconds';
  return st || jsonb_build_object('run', v_run, 'quiz', quiz, 'poll', poll, 'question', question, 'modes', modes);
end $$;

create or replace function public.cs_ping(p_code text, p_device text, p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; sig jsonb; mine jsonb; pmine jsonb; v_total int; v_ttl int;
begin
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  update cs_participants set last_seen = now() where id = q.id;
  select p.ttl_s into v_ttl from cs_runs r join cs_projects p on p.id = r.project_id where r.id = q.run_id;
  select coalesce(jsonb_object_agg(axis, jsonb_build_object('value', value, 'left', ceil(v_ttl - extract(epoch from now() - set_at)))), '{}'::jsonb)
    into sig from cs_signals where participant_id = q.id and value <> 0 and set_at > now() - make_interval(secs => v_ttl);
  select jsonb_build_object('launch', a.launch_id, 'choice', a.choice, 'score', case when l.revealed_at is not null then a.score end)
    into mine from cs_launches l join cs_answers a on a.launch_id = l.id and a.participant_id = q.id
   where l.run_id = q.run_id and l.dismissed_at is null order by l.started_at desc limit 1;
  select jsonb_build_object('launch', a.launch_id) into pmine
    from cs_poll_launches l join cs_poll_answers a on a.launch_id = l.id and a.participant_id = q.id
   where l.run_id = q.run_id and l.dismissed_at is null order by l.started_at desc limit 1;
  select coalesce(sum(a.score),0) into v_total from cs_answers a join cs_launches l on l.id = a.launch_id
   where a.participant_id = q.id and l.revealed_at is not null;
  return jsonb_build_object('ok', true, 'num', q.num, 'signals', sig, 'answer', mine, 'pollAnswer', pmine, 'mode', q.mode, 'total', v_total);
end $$;

create or replace function cs_private.run_stats(p_run uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(r.summary, jsonb_build_object(
    'participants', r.joined_total,
    'peak', r.peak_connected,
    'signals', (select jsonb_agg(jsonb_build_object(
                  'neg',   (select count(*) from cs_events e where e.run_id = r.id and e.kind='signal' and e.axis=g.a and e.dir=-1),
                  'pos',   (select count(*) from cs_events e where e.run_id = r.id and e.kind='signal' and e.axis=g.a and e.dir=1),
                  'warn',  (select count(*) from cs_events e where e.run_id = r.id and e.kind='alert' and e.axis=g.a and e.level=1),
                  'alert', (select count(*) from cs_events e where e.run_id = r.id and e.kind='alert' and e.axis=g.a and e.level=2)
                ) order by g.a) from generate_series(0,2) g(a)),
    'questions', (select count(*) from cs_questions q where q.run_id = r.id),
    'answered',  (select count(*) from cs_questions q where q.run_id = r.id and q.answered_at is not null),
    'answer_seconds', (select coalesce(sum(extract(epoch from q.answered_at - q.created_at)),0)::int from cs_questions q where q.run_id = r.id and q.answered_at is not null),
    'quizzes', (select coalesce(jsonb_agg(jsonb_build_object(
                   'launch', l.id, 'quiz', l.quiz_id, 'body', l.body, 'options', l.options, 'correct', l.correct,
                   'result', cs_private.launch_result(l.id)) order by l.started_at), '[]'::jsonb)
                from cs_launches l where l.run_id = r.id),
    'modes', (select jsonb_build_object('room', count(*) filter (where mode = 'room'), 'remote', count(*) filter (where mode = 'remote'))
                from cs_participants where run_id = r.id),
    'polls', (select coalesce(jsonb_agg(jsonb_build_object('poll', l.poll_id, 'kind', l.kind, 'body', l.body,
                   'result', cs_private.poll_result(l.id)) order by l.started_at), '[]'::jsonb)
                from cs_poll_launches l where l.run_id = r.id)
  ))
  from cs_runs r where r.id = p_run
$$;

revoke execute on all functions in schema cs_private from public, anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'cs\_%' loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
