-- CLASSonar v0.8 (2026-12-02) – szerkesztői jogok, tulajdonosi szűrés, widget-paletta
-- Új: cs_editors tábla; cs_projects.owner_id és palette; a szerkesztő csak a saját alprojektjeit látja és kezeli.
-- Más alkalmazás objektumaihoz ez a migráció nem nyúl (kizárólag cs_ előtagú objektumok).

create table public.cs_editors (
  id          uuid primary key default gen_random_uuid(),
  username    text not null unique check (username ~ '^[a-z][a-z0-9._-]{3,39}$' and username !~ '^[a-z2-9]{6}$'),
  name        text not null check (char_length(name) between 1 and 80),
  email       text not null check (char_length(email) <= 120 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  pass_hash   text not null,
  must_change boolean not null default true,
  valid_from  timestamptz not null default now(),
  valid_until timestamptz,
  disabled    boolean not null default false,
  max_projects int not null default 20 check (max_projects between 1 and 200),
  note        text not null default '' check (char_length(note) <= 200),
  prefs       jsonb not null default '{"mentor": true}'::jsonb,
  last_login  timestamptz,
  mailed_at   timestamptz,
  mail_status text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (valid_until is null or valid_until > valid_from)
);
alter table public.cs_editors enable row level security;

alter table public.cs_projects add column owner_id uuid references public.cs_editors(id) on delete set null;
alter table public.cs_projects add column palette jsonb;
create index cs_projects_owner_idx on public.cs_projects(owner_id);

alter table public.cs_tokens add column editor_id uuid references public.cs_editors(id) on delete cascade;
alter table public.cs_tokens drop constraint cs_tokens_role_check;
alter table public.cs_tokens add constraint cs_tokens_role_check check (role in ('master','teacher','editor'));
create index cs_tokens_editor_idx on public.cs_tokens(editor_id);

-- ───────────────────────── segédfüggvények ─────────────────────────
-- érvényes szerkesztő (jelszócsere után); a lejárt, letiltott vagy még nem induló fiók nem lép be
create function cs_private.editor_raw(p_token text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select e.id from cs_tokens t join cs_editors e on e.id = t.editor_id
   where t.token_hash = cs_private.hash(p_token) and t.role = 'editor' and t.expires_at > now()
     and not e.disabled and e.valid_from <= now() and (e.valid_until is null or e.valid_until > now())
$$;
create function cs_private.editor_of(p_token text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select e.id from cs_editors e where e.id = cs_private.editor_raw(p_token) and not e.must_change
$$;
create function cs_private.is_staff(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select cs_private.is_master(p_token) or cs_private.editor_of(p_token) is not null
$$;
create function cs_private.can_manage(p_token text, p_project uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select cs_private.is_master(p_token)
      or exists(select 1 from cs_projects where id = p_project and owner_id is not null and owner_id = cs_private.editor_of(p_token))
$$;
create or replace function cs_private.can_teach(p_token text, p_project uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists(select 1 from cs_tokens where token_hash = cs_private.hash(p_token) and expires_at > now()
                 and role = 'teacher' and project_id = p_project)
      or cs_private.can_manage(p_token, p_project)
$$;
create function cs_private.new_editor_token(p_editor uuid, p_user text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t text := encode(gen_random_bytes(32), 'hex'); v_until timestamptz;
begin
  delete from cs_tokens where expires_at < now();
  select valid_until into v_until from cs_editors where id = p_editor;
  insert into cs_tokens(token_hash, role, username, editor_id, expires_at)
  values (cs_private.hash(t), 'editor', p_user, p_editor, least(now() + interval '12 hours', coalesce(v_until, now() + interval '12 hours')));
  return t;
end $$;
create function cs_private.gen_password() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare a constant text := 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; r text;
begin
  loop
    b := gen_random_bytes(12); r := '';
    for i in 0..11 loop r := r || substr(a, (get_byte(b, i) % 55) + 1, 1); end loop;
    exit when r ~ '[a-z]' and r ~ '[A-Z]' and r ~ '[0-9]';
  end loop;
  return substr(r,1,4) || '-' || substr(r,5,4) || '-' || substr(r,9,4);
end $$;
create function cs_private.valid_palette(p jsonb) returns boolean
language sql immutable as $$
  select p is null or (
    jsonb_typeof(p) = 'object' and char_length(p::text) < 700
    and not exists(select 1 from jsonb_object_keys(p) k where k not in ('id','light','bg','blobs','accent','neg','pos'))
    and coalesce(p->>'id','x') ~ '^[a-z0-9_-]{1,20}$'
    and jsonb_typeof(p->'light') = 'boolean'
    and (p->>'accent') ~ '^#[0-9a-f]{6}$' and (p->>'neg') ~ '^#[0-9a-f]{6}$' and (p->>'pos') ~ '^#[0-9a-f]{6}$'
    and jsonb_typeof(p->'bg') = 'array' and jsonb_array_length(p->'bg') = 3
    and jsonb_typeof(p->'blobs') = 'array' and jsonb_array_length(p->'blobs') = 3
    and not exists(select 1 from jsonb_array_elements_text(p->'bg') c where c !~ '^#[0-9a-f]{6}$')
    and not exists(select 1 from jsonb_array_elements_text(p->'blobs') c where c !~ '^#[0-9a-f]{6}$'))
$$;
create function cs_private.username_from(p_name text) returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare base text; cand text; n int := 0;
begin
  base := regexp_replace(translate(lower(btrim(p_name)), 'áéíóöőúüű', 'aeioouuuu'), '[^a-z0-9]+', '.', 'g');
  base := btrim(base, '.'); if base !~ '^[a-z]' then base := 'szerkeszto.' || base; end if;
  base := left(base, 30); cand := base;
  while char_length(cand) < 4 or cand ~ '^[a-z2-9]{6}$' or exists(select 1 from cs_editors where username = cand) or exists(select 1 from cs_admins where username = cand) loop
    n := n + 1; cand := left(base, 30) || n;
  end loop;
  return cand;
end $$;

create or replace function cs_private.project_json(p cs_projects) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('id', p.id, 'code', p.code, 'title', p.title, 'group', p.group_name, 'hasPin', p.pin_hash is not null,
    'warn', p.warn_pct, 'alert', p.alert_pct, 'min', p.min_count, 'ttl', p.ttl_s, 'hyst', p.hyst_pct, 'moderate', p.moderate, 'archived', p.archived,
    'createdAt', p.created_at, 'updatedAt', p.updated_at, 'palette', p.palette, 'owner', p.owner_id,
    'ownerName', (select e.name from cs_editors e where e.id = p.owner_id))
$$;

create or replace function public.cs_state(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code));
  if not found or prj.archived then return cs_private.err('nocode', 'Nincs ilyen aktív munkamenet.'); end if;
  return jsonb_build_object('ok', true, 'now', extract(epoch from clock_timestamp()), 'title', prj.title, 'code', prj.code,
    'showQr', prj.show_qr, 'ttl', prj.ttl_s, 'palette', prj.palette) || cs_private.live(prj);
end $$;
create or replace function public.cs_teacher_state(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects; v_live jsonb; v_run uuid; l cs_launches;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code));
  if not found or not cs_private.can_teach(p_token, prj.id) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if prj.archived then return cs_private.err('nocode', 'Ez a munkamenet archivált.'); end if;
  perform cs_private.close_stale(prj.id);
  v_live := cs_private.live(prj);
  v_run := (v_live->>'run')::uuid;
  if v_live->'quiz' is not null and v_live->'quiz' <> 'null'::jsonb then
    select * into l from cs_launches where id = (v_live#>>'{quiz,id}')::uuid;
    v_live := jsonb_set(v_live, '{quiz,correct}', coalesce(to_jsonb(l.correct), 'null'::jsonb));
    v_live := jsonb_set(v_live, '{quiz,quizId}', coalesce(to_jsonb(l.quiz_id), 'null'::jsonb));
  end if;
  return jsonb_build_object('ok', true, 'now', extract(epoch from clock_timestamp()), 'title', prj.title, 'code', prj.code,
    'showQr', prj.show_qr, 'ttl', prj.ttl_s, 'warn', prj.warn_pct, 'alert', prj.alert_pct, 'isMaster', cs_private.is_staff(p_token), 'moderate', prj.moderate,
    'joined', coalesce((select joined_total from cs_runs where id = v_run), 0),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'num', num, 'body', body,
                    'age', extract(epoch from now() - created_at)::int, 'shown', shown_at is not null) order by id)
                  from cs_questions where run_id = v_run and answered_at is null), '[]'::jsonb),
    'done', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'num', d.num, 'body', d.body) order by d.answered_at desc, d.id desc)
                  from (select id, num, body, answered_at from cs_questions
                         where run_id = v_run and answered_at is not null order by answered_at desc, id desc limit 5) d), '[]'::jsonb),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'body', z.body, 'options', z.options, 'correct', z.correct,
                    'duration', z.duration_s,
                    'used', exists(select 1 from cs_launches x where x.run_id = v_run and x.quiz_id = z.id)) order by z.position)
                  from cs_quizzes z where z.project_id = prj.id), '[]'::jsonb)
  ) || v_live;
end $$;
create or replace function public.cs_master_overview(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_master boolean := cs_private.is_master(p_token); v_ed uuid := cs_private.editor_of(p_token);
begin
  if not v_master and v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  perform cs_private.close_stale();
  return jsonb_build_object('ok', true, 'projects', coalesce((
    select jsonb_agg(cs_private.project_json(p) || jsonb_build_object(
      'quizCount', (select count(*) from cs_quizzes z where z.project_id = p.id),
      'runs', (select count(*) from cs_runs r where r.project_id = p.id),
      'participants', (select coalesce(sum(joined_total),0) from cs_runs r where r.project_id = p.id),
      'lastRun', (select max(started_at) from cs_runs r where r.project_id = p.id),
      'live', (select count(*) from cs_participants q join cs_runs r on r.id = q.run_id
                where r.project_id = p.id and r.ended_at is null and q.last_seen > now() - interval '20 seconds')
    ) order by p.archived, p.updated_at desc) from cs_projects p where v_master or p.owner_id = v_ed), '[]'::jsonb));
end $$;
create or replace function public.cs_project_get(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects;
begin
  if not cs_private.is_staff(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if not cs_private.can_manage(p_token, p_id) then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  select * into p from cs_projects where id = p_id;
  if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  return jsonb_build_object('ok', true, 'project', cs_private.project_json(p),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'body', body, 'options', options, 'correct', correct, 'duration', duration_s)
                         order by position) from cs_quizzes where project_id = p.id), '[]'::jsonb));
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
  return public.cs_project_get(p_token, p_id);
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
  return jsonb_build_object('ok', true, 'project', cs_private.project_json(p));
end $$;
create or replace function public.cs_project_action(p_token text, p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; n cs_projects; r uuid;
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
    return jsonb_build_object('ok', true, 'project', cs_private.project_json(n));
  elsif p_action = 'archive' then
    for r in select id from cs_runs where project_id = p.id and ended_at is null loop perform cs_private.close_run(r); end loop;
    update cs_projects set archived = true, show_qr = false, updated_at = now() where id = p.id;
    delete from cs_tokens where project_id = p.id;
  elsif p_action = 'restore' then
    update cs_projects set archived = false, updated_at = now() where id = p.id;
  elsif p_action = 'delete' then
    if not p.archived then return cs_private.err('input', 'Törölni csak archivált alprojektet lehet.'); end if;
    delete from cs_projects where id = p.id;
  else
    return cs_private.err('input', 'Ismeretlen művelet.');
  end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.cs_analytics(p_token text, p_days int default 30, p_project uuid default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_master boolean := cs_private.is_master(p_token); v_ed uuid := cs_private.editor_of(p_token); v_from timestamptz; v_first date; v_today date := (now() at time zone 'Europe/Budapest')::date; result jsonb;
begin
  if not v_master and v_ed is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  perform cs_private.close_stale();
  if p_days is null or p_days <= 0 then
    select min((r.started_at at time zone 'Europe/Budapest')::date) into v_first from cs_runs r join cs_projects q on q.id = r.project_id
     where (p_project is null or r.project_id = p_project) and (v_master or q.owner_id = v_ed);
    v_first := coalesce(v_first, v_today);
  else
    v_first := v_today - (least(p_days, 730) - 1);
  end if;
  v_from := v_first::timestamp at time zone 'Europe/Budapest';

  with runs as materialized (
    select r.id, r.project_id, p.title, p.group_name, p.code, r.started_at, r.ended_at,
           (r.started_at at time zone 'Europe/Budapest')::date as day, cs_private.run_stats(r.id) as s
      from cs_runs r join cs_projects p on p.id = r.project_id
     where r.started_at >= v_from and (p_project is null or r.project_id = p_project) and (v_master or p.owner_id = v_ed)
  ),
  flat as (
    select runs.*,
      (s->>'participants')::int as participants, (s->>'peak')::int as peak,
      (select coalesce(sum((x->>'neg')::int + (x->>'pos')::int),0) from jsonb_array_elements(s->'signals') x) as signals,
      (select coalesce(sum((x->>'warn')::int + (x->>'alert')::int),0) from jsonb_array_elements(s->'signals') x) as alerts,
      (s->>'questions')::int as questions, (s->>'answered')::int as answered, (s->>'answer_seconds')::int as answer_seconds,
      jsonb_array_length(s->'quizzes') as quizzes
    from runs
  ),
  quiz as (
    select runs.project_id, runs.title, z->>'body' as body, z->>'quiz' as quiz_id, (z->>'correct')::int as correct,
      (z#>>'{result,answered}')::int as answered, (z#>>'{result,participants}')::int as participants,
      (z#>>'{result,correct_count}')::int as correct_count
    from runs, jsonb_array_elements(runs.s->'quizzes') z
  )
  select jsonb_build_object(
    'ok', true, 'from', v_first, 'to', v_today,
    'totals', jsonb_build_object(
      'projects', (select count(*) from cs_projects where not archived and (p_project is null or id = p_project) and (v_master or owner_id = v_ed)),
      'usedProjects', (select count(distinct project_id) from flat),
      'runs', (select count(*) from flat),
      'participants', (select coalesce(sum(participants),0) from flat),
      'signals', (select coalesce(sum(signals),0) from flat),
      'alerts', (select coalesce(sum(alerts),0) from flat),
      'questions', (select coalesce(sum(questions),0) from flat),
      'answered', (select coalesce(sum(answered),0) from flat),
      'answerSeconds', (select coalesce(sum(answer_seconds),0) from flat),
      'quizzes', (select count(*) from quiz),
      'quizAnswers', (select coalesce(sum(answered),0) from quiz),
      'quizPossible', (select coalesce(sum(greatest(participants, answered)),0) from quiz),
      'quizGraded', (select coalesce(sum(answered),0) from quiz where correct is not null),
      'quizCorrect', (select coalesce(sum(correct_count),0) from quiz where correct is not null)
    ),
    'daily', (select jsonb_agg(jsonb_build_object('day', d.day, 'runs', coalesce(x.runs,0), 'participants', coalesce(x.participants,0),
                'signals', coalesce(x.signals,0), 'questions', coalesce(x.questions,0)) order by d.day)
              from (select generate_series(v_first, v_today, interval '1 day')::date as day) d
              left join (select day, count(*) runs, sum(participants) participants, sum(signals) signals, sum(questions) questions
                           from flat group by day) x on x.day = d.day),
    'axes', (select jsonb_agg(jsonb_build_object(
                'neg',   (select coalesce(sum((s#>>array['signals', a::text, 'neg'])::int),0) from flat),
                'pos',   (select coalesce(sum((s#>>array['signals', a::text, 'pos'])::int),0) from flat),
                'warn',  (select coalesce(sum((s#>>array['signals', a::text, 'warn'])::int),0) from flat),
                'alert', (select coalesce(sum((s#>>array['signals', a::text, 'alert'])::int),0) from flat)
              ) order by a) from generate_series(0,2) a),
    'projects', coalesce((select jsonb_agg(row_to_json(x) order by x.participants desc, x.title) from (
                select f.project_id as id, f.title, f.group_name as "group", f.code, count(*) as runs, sum(f.participants) as participants,
                  sum(f.signals) as signals, sum(f.alerts) as alerts, sum(f.questions) as questions, sum(f.quizzes) as quizzes,
                  (select coalesce(sum(q.answered),0) from quiz q where q.project_id = f.project_id and q.correct is not null) as graded,
                  (select coalesce(sum(q.correct_count),0) from quiz q where q.project_id = f.project_id and q.correct is not null) as correct
                from flat f group by f.project_id, f.title, f.group_name, f.code) x), '[]'::jsonb),
    'runs', coalesce((select jsonb_agg(row_to_json(x) order by x.started desc) from (
                select id, project_id as project, title, started_at as started, ended_at as ended, participants, peak, signals, alerts,
                  questions, quizzes from flat order by started_at desc limit 200) x), '[]'::jsonb),
    'quizzes', coalesce((select jsonb_agg(row_to_json(x) order by x.launches desc, x.answered desc) from (
                select q.title, q.body, count(*) as launches, sum(q.answered) as answered, sum(greatest(q.participants, q.answered)) as possible,
                  sum(q.answered) filter (where q.correct is not null) as graded,
                  sum(q.correct_count) filter (where q.correct is not null) as correct
                from quiz q group by q.project_id, q.title, q.quiz_id, q.body order by 3 desc, 4 desc limit 100) x), '[]'::jsonb)
  ) into result;
  return result;
end $$;
create or replace function public.cs_run_detail(p_token text, p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r cs_runs; p cs_projects;
begin
  if not cs_private.is_staff(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into r from cs_runs where id = p_run;
  if not found or not cs_private.can_manage(p_token, r.project_id) then return cs_private.err('nocode', 'A munkamenet nem található.'); end if;
  select * into p from cs_projects where id = r.project_id;
  return jsonb_build_object('ok', true, 'title', p.title, 'started', r.started_at, 'ended', r.ended_at, 'stats', cs_private.run_stats(r.id),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('t', minute, 'connected', connected,
                    'v', jsonb_build_array(n0, p0, n1, p1, n2, p2)) order by minute) from cs_timeline where run_id = r.id), '[]'::jsonb));
end $$;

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

-- ───────────────────────── saját profil, jelszócsere, beállítások ─────────────────────────
create function public.cs_me(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e cs_editors; v_id uuid := cs_private.editor_raw(p_token);
begin
  if cs_private.is_master(p_token) then
    return jsonb_build_object('ok', true, 'role', 'master', 'mustChange', false);
  end if;
  if v_id is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into e from cs_editors where id = v_id;
  return jsonb_build_object('ok', true, 'role', 'editor', 'user', e.username, 'name', e.name, 'mustChange', e.must_change,
    'validUntil', e.valid_until, 'maxProjects', e.max_projects, 'prefs', e.prefs,
    'projectCount', (select count(*) from cs_projects where owner_id = e.id));
end $$;

create function public.cs_password_change(p_token text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e cs_editors; v_id uuid := cs_private.editor_raw(p_token); n text := left(coalesce(p_new, ''), 200);
begin
  if v_id is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into e from cs_editors where id = v_id for update;
  if (select count(*) from cs_attempts where scope = 'pw:' || e.username and at > now() - interval '15 minutes') >= 8 then
    return cs_private.err('rate', 'Túl sok próbálkozás. Várj 15 percet.');
  end if;
  if e.pass_hash <> crypt(coalesce(p_old, ''), e.pass_hash) then
    insert into cs_attempts(scope) values ('pw:' || e.username);
    return cs_private.err('bad', 'A jelenlegi jelszó hibás.');
  end if;
  if char_length(n) < 10 or n !~ '[A-Za-z]' or n !~ '[0-9]' then
    return cs_private.err('input', 'Az új jelszó legalább 10 karakter legyen, betűt és számjegyet is tartalmazzon.');
  end if;
  if n = p_old then return cs_private.err('input', 'Az új jelszó térjen el a jelenlegitől.'); end if;
  update cs_editors set pass_hash = crypt(n, gen_salt('bf', 10)), must_change = false, updated_at = now() where id = e.id;
  delete from cs_tokens where editor_id = e.id and token_hash <> cs_private.hash(p_token);
  return jsonb_build_object('ok', true);
end $$;

create function public.cs_prefs_save(p_token text, p_prefs jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid := cs_private.editor_raw(p_token); cur jsonb; nxt jsonb;
begin
  if v_id is null then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if jsonb_typeof(p_prefs) <> 'object' or char_length(p_prefs::text) > 600 then return cs_private.err('input', 'Érvénytelen beállítás.'); end if;
  select prefs into cur from cs_editors where id = v_id;
  nxt := cur;
  if p_prefs ? 'mentor' and jsonb_typeof(p_prefs->'mentor') = 'boolean' then nxt := nxt || jsonb_build_object('mentor', p_prefs->'mentor'); end if;
  if p_prefs ? 'theme' and p_prefs->>'theme' in ('dark','light') then nxt := nxt || jsonb_build_object('theme', p_prefs->>'theme'); end if;
  if p_prefs ? 'tours' and jsonb_typeof(p_prefs->'tours') = 'array' and jsonb_array_length(p_prefs->'tours') <= 10
     and not exists(select 1 from jsonb_array_elements_text(p_prefs->'tours') t where t !~ '^[a-z0-9_-]{1,20}$') then
    nxt := nxt || jsonb_build_object('tours', p_prefs->'tours');
  end if;
  update cs_editors set prefs = nxt where id = v_id;
  return jsonb_build_object('ok', true, 'prefs', nxt);
end $$;

-- ───────────────────────── szerkesztői fiókok kezelése (csak master) ─────────────────────────
create function cs_private.editor_json(e cs_editors) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('id', e.id, 'username', e.username, 'name', e.name, 'email', e.email, 'validFrom', e.valid_from,
    'validUntil', e.valid_until, 'disabled', e.disabled, 'mustChange', e.must_change, 'maxProjects', e.max_projects, 'note', e.note,
    'lastLogin', e.last_login, 'mailedAt', e.mailed_at, 'mailStatus', e.mail_status, 'createdAt', e.created_at,
    'status', case when e.disabled then 'disabled' when e.valid_from > now() then 'scheduled'
                   when e.valid_until is not null and e.valid_until <= now() then 'expired' else 'active' end,
    'projects', (select count(*) from cs_projects p where p.owner_id = e.id),
    'activeProjects', (select count(*) from cs_projects p where p.owner_id = e.id and not p.archived),
    'runs', (select count(*) from cs_runs r join cs_projects p on p.id = r.project_id where p.owner_id = e.id))
$$;

create function public.cs_editors_list(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  return jsonb_build_object('ok', true, 'editors', coalesce((select jsonb_agg(cs_private.editor_json(e) order by e.disabled, e.name) from cs_editors e), '[]'::jsonb));
end $$;

create function public.cs_editor_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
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
  return jsonb_build_object('ok', true, 'editor', cs_private.editor_json(e));
end $$;

create function public.cs_editor_action(p_token text, p_id uuid, p_action text, p_arg jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e cs_editors; v_pw text; v_base timestamptz;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into e from cs_editors where id = p_id for update;
  if not found then return cs_private.err('nocode', 'A szerkesztő nem található.'); end if;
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

-- ───────────────────────── jogosultságok ─────────────────────────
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
