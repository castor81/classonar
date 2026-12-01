-- CLASSonar v0.2 (2026-12-01) – adatbázis-séma
-- Minden tábla cs_ előtagú, RLS bekapcsolva, szabály (policy) nélkül:
-- a táblákhoz csak az itt definiált, ellenőrzött függvényeken át lehet hozzáférni.
-- Más alkalmazás objektumaihoz ez a migráció nem nyúl.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists cs_private;
revoke all on schema cs_private from public, anon, authenticated;

-- ───────────────────────── táblák ─────────────────────────
create table public.cs_admins (
  username   text primary key,
  pass_hash  text not null,
  created_at timestamptz not null default now()
);

create table public.cs_projects (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  title      text not null check (char_length(title) between 1 and 120),
  group_name text not null default '' check (char_length(group_name) <= 80),
  pin_hash   text,
  warn_pct   int  not null default 30  check (warn_pct between 5 and 95),
  alert_pct  int  not null default 50  check (alert_pct between 10 and 100),
  min_count  int  not null default 3   check (min_count between 1 and 100),
  ttl_s      int  not null default 120 check (ttl_s between 30 and 600),
  hyst_pct   int  not null default 10  check (hyst_pct between 0 and 30),
  show_qr    boolean not null default false,
  archived   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (alert_pct > warn_pct)
);

create table public.cs_tokens (
  token_hash text primary key,
  role       text not null check (role in ('master','teacher')),
  username   text,
  project_id uuid references public.cs_projects(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index cs_tokens_project_idx on public.cs_tokens(project_id);

create table public.cs_attempts (
  id    bigint generated always as identity primary key,
  scope text not null,
  at    timestamptz not null default now()
);
create index cs_attempts_scope_idx on public.cs_attempts(scope, at);

create table public.cs_runs (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references public.cs_projects(id) on delete cascade,
  started_at       timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  ended_at         timestamptz,
  levels           jsonb not null default '{}'::jsonb,
  joined_total     int not null default 0,
  peak_connected   int not null default 0,
  summary          jsonb
);
create unique index cs_runs_open_idx on public.cs_runs(project_id) where ended_at is null;
create index cs_runs_project_idx on public.cs_runs(project_id, started_at desc);

create table public.cs_participants (
  id               bigint generated always as identity primary key,
  run_id           uuid not null references public.cs_runs(id) on delete cascade,
  device_hash      text not null,
  num              int not null,
  joined_at        timestamptz not null default now(),
  last_seen        timestamptz not null default now(),
  last_question_at timestamptz,
  unique (run_id, device_hash)
);
create index cs_participants_seen_idx on public.cs_participants(run_id, last_seen);

create table public.cs_signals (
  participant_id bigint not null references public.cs_participants(id) on delete cascade,
  axis           smallint not null check (axis between 0 and 2),
  value          smallint not null check (value between -1 and 1),
  set_at         timestamptz not null default now(),
  primary key (participant_id, axis)
);

create table public.cs_timeline (
  run_id    uuid not null references public.cs_runs(id) on delete cascade,
  minute    timestamptz not null,
  connected int not null default 0,
  n0 int not null default 0, p0 int not null default 0,
  n1 int not null default 0, p1 int not null default 0,
  n2 int not null default 0, p2 int not null default 0,
  primary key (run_id, minute)
);

create table public.cs_events (
  id     bigint generated always as identity primary key,
  run_id uuid not null references public.cs_runs(id) on delete cascade,
  at     timestamptz not null default now(),
  kind   text not null check (kind in ('signal','alert')),
  axis   smallint not null,
  dir    smallint not null,
  level  smallint not null default 0
);
create index cs_events_run_idx on public.cs_events(run_id, kind);

create table public.cs_questions (
  id          bigint generated always as identity primary key,
  run_id      uuid not null references public.cs_runs(id) on delete cascade,
  num         int not null,
  body        text not null check (char_length(body) between 1 and 200),
  created_at  timestamptz not null default now(),
  answered_at timestamptz
);
create index cs_questions_run_idx on public.cs_questions(run_id, answered_at, id);

create table public.cs_quizzes (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cs_projects(id) on delete cascade,
  position   int not null,
  body       text not null check (char_length(body) between 1 and 300),
  options    jsonb not null,
  correct    int,
  duration_s int not null default 60 check (duration_s in (60,120,180))
);
create index cs_quizzes_project_idx on public.cs_quizzes(project_id, position);

create table public.cs_launches (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references public.cs_runs(id) on delete cascade,
  quiz_id      uuid references public.cs_quizzes(id) on delete set null,
  body         text not null,
  options      jsonb not null,
  correct      int,
  duration_s   int not null,
  started_at   timestamptz not null default now(),
  ends_at      timestamptz not null,
  revealed_at  timestamptz,
  dismissed_at timestamptz,
  result       jsonb
);
create index cs_launches_run_idx on public.cs_launches(run_id, started_at desc);
create index cs_launches_quiz_idx on public.cs_launches(quiz_id);

create table public.cs_answers (
  launch_id      uuid not null references public.cs_launches(id) on delete cascade,
  participant_id bigint not null references public.cs_participants(id) on delete cascade,
  choice         int not null,
  answered_at    timestamptz not null default now(),
  score          int not null default 0,
  primary key (launch_id, participant_id)
);
create index cs_answers_participant_idx on public.cs_answers(participant_id);

do $$
declare t text;
begin
  foreach t in array array['cs_admins','cs_projects','cs_tokens','cs_attempts','cs_runs','cs_participants','cs_signals',
                           'cs_timeline','cs_events','cs_questions','cs_quizzes','cs_launches','cs_answers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ───────────────────────── belső segédfüggvények ─────────────────────────
create function cs_private.err(p_code text, p_message text) returns jsonb
language sql immutable set search_path = ''
as $$ select jsonb_build_object('ok', false, 'error', p_code, 'message', p_message) $$;

create function cs_private.hash(p text) returns text
language sql immutable set search_path = public, extensions
as $$ select encode(digest(coalesce(p,''), 'sha256'), 'hex') $$;

create function cs_private.client_ip() returns text
language plpgsql stable set search_path = public, extensions as $$
declare h json; ip text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  ip := coalesce(h->>'x-cs-ip', h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1), 'local');
  return left(cs_private.hash('ip:' || ip), 24);
end $$;

-- Rendszergazda (master) létrehozása / jelszócsere. Csak az adatbázis tulajdonosa futtathatja
-- (Supabase SQL Editor):  select cs_private.set_admin('felhasznalonev', 'hosszu-jelszo');
create function cs_private.set_admin(p_user text, p_password text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  if char_length(coalesce(btrim(p_user),'')) < 3 then raise exception 'A felhasználónév legalább 3 karakter legyen.'; end if;
  if char_length(coalesce(p_password,'')) < 10 then raise exception 'A jelszó legalább 10 karakter legyen.'; end if;
  insert into cs_admins(username, pass_hash) values (lower(btrim(p_user)), crypt(p_password, gen_salt('bf', 10)))
  on conflict (username) do update set pass_hash = excluded.pass_hash;
  delete from cs_tokens where username = lower(btrim(p_user));
  delete from cs_attempts where scope = 'user:' || lower(btrim(p_user));
  return 'Rendben: ' || lower(btrim(p_user));
end $$;

create function cs_private.new_token(p_role text, p_user text, p_project uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t text := encode(gen_random_bytes(32), 'hex');
begin
  delete from cs_tokens where expires_at < now();
  insert into cs_tokens(token_hash, role, username, project_id, expires_at)
  values (cs_private.hash(t), p_role, p_user, p_project, now() + interval '12 hours');
  return t;
end $$;

create function cs_private.is_master(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists(select 1 from cs_tokens where token_hash = cs_private.hash(p_token) and role = 'master' and expires_at > now())
$$;

create function cs_private.can_teach(p_token text, p_project uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists(select 1 from cs_tokens where token_hash = cs_private.hash(p_token) and expires_at > now()
                 and (role = 'master' or (role = 'teacher' and project_id = p_project)))
$$;

create function cs_private.new_code() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; b bytea;
begin
  loop
    b := gen_random_bytes(6); c := '';
    for i in 0..5 loop c := c || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
    exit when not exists(select 1 from cs_projects where code = c);
  end loop;
  return c;
end $$;

create function cs_private.launch_result(p_launch uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(l.result, jsonb_build_object(
    'counts', (select jsonb_agg((select count(*) from cs_answers a where a.launch_id = l.id and a.choice = g.i) order by g.i)
                 from generate_series(0, jsonb_array_length(l.options) - 1) g(i)),
    'answered', (select count(*) from cs_answers a where a.launch_id = l.id),
    'participants', (select count(*) from cs_participants p where p.run_id = l.run_id and p.joined_at <= coalesce(l.revealed_at, l.ends_at)),
    'correct_count', (select count(*) from cs_answers a where a.launch_id = l.id and a.choice = l.correct)
  ))
  from cs_launches l where l.id = p_launch
$$;

create function cs_private.dismiss_launches(p_run uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  update cs_launches set result = cs_private.launch_result(id), dismissed_at = now()
   where run_id = p_run and dismissed_at is null;
end $$;

create function cs_private.run_stats(p_run uuid) returns jsonb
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
                from cs_launches l where l.run_id = r.id)
  ))
  from cs_runs r where r.id = p_run
$$;

-- Munkamenet lezárása: összesítés mentése, majd a hallgatói szintű adatok törlése.
create function cs_private.close_run(p_run uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r cs_runs;
begin
  select * into r from cs_runs where id = p_run and ended_at is null for update;
  if not found then return; end if;
  if r.joined_total = 0 and not exists(select 1 from cs_launches where run_id = r.id) then
    delete from cs_runs where id = r.id; return;
  end if;
  perform cs_private.dismiss_launches(r.id);
  update cs_runs set summary = cs_private.run_stats(r.id) where id = r.id;
  update cs_runs set ended_at = greatest(started_at, last_activity_at) where id = r.id;
  delete from cs_participants where run_id = r.id;
  delete from cs_questions where run_id = r.id;
end $$;

create function cs_private.close_stale(p_project uuid default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r record;
begin
  for r in select id from cs_runs where ended_at is null and last_activity_at < now() - interval '3 hours'
             and (p_project is null or project_id = p_project) loop
    perform cs_private.close_run(r.id);
  end loop;
end $$;

create function cs_private.open_run(p_project uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid;
begin
  perform cs_private.close_stale(p_project);
  select id into v from cs_runs where project_id = p_project and ended_at is null;
  if v is null then
    insert into cs_runs(project_id) values (p_project) on conflict do nothing returning id into v;
    if v is null then select id into v from cs_runs where project_id = p_project and ended_at is null; end if;
  end if;
  return v;
end $$;

-- Küszöbszámítás a szerveren (hiszterézissel); minden nézet ugyanezt az eredményt kapja.
create function cs_private.compute(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r cs_runs; p cs_projects;
  v_conn int; a int; d int; c int; pct numeric; raw int; prev int; lvl int;
  counts int[] := array[0,0,0,0,0,0];
  axes jsonb := '[]'::jsonb; v_levels jsonb := '{}'::jsonb;
  ax_level int; ax_dir int; ax_pct numeric; ax jsonb;
  top_axis int; top_dir int; top_level int := 0; top_pct numeric := 0;
begin
  select * into r from cs_runs where id = p_run for update;
  select * into p from cs_projects where id = r.project_id;
  select count(*) into v_conn from cs_participants where run_id = p_run and last_seen > now() - interval '20 seconds';

  for a in 0..2 loop
    ax_level := 0; ax_dir := 0; ax_pct := 0; ax := '{}'::jsonb;
    foreach d in array array[-1,1] loop
      select count(*) into c from cs_signals s join cs_participants q on q.id = s.participant_id
        where q.run_id = p_run and q.last_seen > now() - interval '20 seconds'
          and s.axis = a and s.value = d and s.set_at > now() - make_interval(secs => p.ttl_s);
      pct := case when v_conn > 0 then round(c * 100.0 / v_conn, 1) else 0 end;
      raw := case when c >= p.min_count and pct >= p.alert_pct then 2
                  when c >= p.min_count and pct >= p.warn_pct then 1 else 0 end;
      prev := coalesce((r.levels->>(a || ':' || d))::int, 0);
      lvl := raw;
      if prev > raw and c >= p.min_count then
        if prev = 2 and pct >= p.alert_pct - p.hyst_pct then lvl := 2;
        elsif pct >= p.warn_pct - p.hyst_pct then lvl := greatest(raw, 1);
        end if;
      end if;
      if lvl > prev then
        insert into cs_events(run_id, kind, axis, dir, level) values (p_run, 'alert', a, d, lvl);
      end if;
      v_levels := v_levels || jsonb_build_object(a || ':' || d, lvl);
      counts[a*2 + (case when d = -1 then 1 else 2 end)] := c;
      ax := ax || jsonb_build_object(case when d = -1 then 'neg' else 'pos' end, c,
                                     case when d = -1 then 'negPct' else 'posPct' end, pct);
      if lvl > ax_level or (lvl = ax_level and pct > ax_pct) then ax_level := lvl; ax_dir := d; ax_pct := pct; end if;
    end loop;
    axes := axes || jsonb_build_array(ax || jsonb_build_object('level', ax_level, 'dir', ax_dir));
    if ax_level > top_level or (ax_level = top_level and ax_level > 0 and ax_pct > top_pct) then
      top_level := ax_level; top_axis := a; top_dir := ax_dir; top_pct := ax_pct;
    end if;
  end loop;

  if r.ended_at is null then
    update cs_runs set levels = v_levels,
           peak_connected = greatest(peak_connected, v_conn),
           last_activity_at = case when v_conn > 0 and last_activity_at < now() - interval '30 seconds' then now() else last_activity_at end
     where id = p_run and (levels is distinct from v_levels or peak_connected < v_conn
                           or (v_conn > 0 and last_activity_at < now() - interval '30 seconds'));
    if v_conn > 0 then
      insert into cs_timeline as t (run_id, minute, connected, n0, p0, n1, p1, n2, p2)
      values (p_run, date_trunc('minute', now()), v_conn, counts[1], counts[2], counts[3], counts[4], counts[5], counts[6])
      on conflict (run_id, minute) do update set
        connected = greatest(t.connected, excluded.connected),
        n0 = greatest(t.n0, excluded.n0), p0 = greatest(t.p0, excluded.p0),
        n1 = greatest(t.n1, excluded.n1), p1 = greatest(t.p1, excluded.p1),
        n2 = greatest(t.n2, excluded.n2), p2 = greatest(t.p2, excluded.p2)
      where t.connected < excluded.connected or t.n0 < excluded.n0 or t.p0 < excluded.p0 or t.n1 < excluded.n1
         or t.p1 < excluded.p1 or t.n2 < excluded.n2 or t.p2 < excluded.p2;
    end if;
  end if;

  return jsonb_build_object('connected', v_conn, 'axes', axes,
    'top', case when top_level > 0 then jsonb_build_object('axis', top_axis, 'dir', top_dir, 'level', top_level) end);
end $$;

create function cs_private.live(p_project cs_projects) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_run uuid; l cs_launches; st jsonb; quiz jsonb; question jsonb; res jsonb; top3 jsonb; v_more int;
begin
  select id into v_run from cs_runs where project_id = p_project.id and ended_at is null;
  if v_run is null then
    return jsonb_build_object('run', null, 'connected', 0, 'axes', null, 'top', null, 'quiz', null, 'question', null);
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

  select jsonb_build_object('id', id, 'num', num, 'body', body) into question
    from cs_questions where run_id = v_run and answered_at is null order by id limit 1;
  if question is not null then
    select count(*) - 1 into v_more from cs_questions where run_id = v_run and answered_at is null;
    question := question || jsonb_build_object('more', v_more);
  end if;

  return st || jsonb_build_object('run', v_run, 'quiz', quiz, 'question', question);
end $$;

revoke execute on all functions in schema cs_private from public, anon, authenticated;

-- ───────────────────────── belépés ─────────────────────────
create function public.cs_login(p_user text, p_secret text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  u text := lower(btrim(left(coalesce(p_user,''), 80))); s text := left(coalesce(p_secret,''), 200);
  ip text := cs_private.client_ip(); adm cs_admins; prj cs_projects; scope_user text;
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
  insert into cs_attempts(scope) values ('ip:' || ip), (scope_user);
  return cs_private.err('bad', 'Hibás felhasználónév/kód vagy jelszó/PIN.');
end $$;

create function public.cs_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  delete from cs_tokens where token_hash = cs_private.hash(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── hallgató + vászon ─────────────────────────
create function public.cs_state(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code));
  if not found or prj.archived then return cs_private.err('nocode', 'Nincs ilyen aktív munkamenet.'); end if;
  return jsonb_build_object('ok', true, 'now', extract(epoch from clock_timestamp()), 'title', prj.title, 'code', prj.code,
    'showQr', prj.show_qr, 'ttl', prj.ttl_s) || cs_private.live(prj);
end $$;

create function public.cs_join(p_code text, p_device text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects; v_run uuid; q cs_participants; ip text := cs_private.client_ip(); v_num int; dh text;
begin
  if char_length(coalesce(p_device,'')) not between 16 and 80 then return cs_private.err('device', 'Érvénytelen eszközazonosító.'); end if;
  select * into prj from cs_projects where code = upper(btrim(p_code)) and not archived;
  if not found then return cs_private.err('nocode', 'Nincs ilyen aktív munkamenet. Ellenőrizd a kódot.'); end if;
  v_run := cs_private.open_run(prj.id);
  dh := cs_private.hash(prj.id::text || ':' || p_device);
  select * into q from cs_participants where run_id = v_run and device_hash = dh;
  if not found then
    perform 1 from cs_runs where id = v_run for update;
    select * into q from cs_participants where run_id = v_run and device_hash = dh;
  end if;
  if q.id is null then
    if (select count(*) from cs_attempts where scope = 'join:' || ip and at > now() - interval '10 minutes') >= 900
       or (select count(*) from cs_participants where run_id = v_run) >= 500 then
      return cs_private.err('full', 'Most nem lehet több résztvevőt fogadni.');
    end if;
    insert into cs_attempts(scope) values ('join:' || ip);
    update cs_runs set joined_total = joined_total + 1, last_activity_at = now() where id = v_run returning joined_total into v_num;
    insert into cs_participants(run_id, device_hash, num) values (v_run, dh, v_num) returning * into q;
  else
    update cs_participants set last_seen = now() where id = q.id;
  end if;
  return jsonb_build_object('ok', true, 'run', v_run, 'num', q.num, 'title', prj.title, 'ttl', prj.ttl_s);
end $$;

-- a résztvevő keresése a megadott, még nyitott munkamenetben
create function cs_private.participant(p_code text, p_device text, p_run uuid) returns cs_participants
language sql stable security definer set search_path = public, extensions as $$
  select q.* from cs_participants q
    join cs_runs r on r.id = q.run_id and r.ended_at is null and r.id = p_run
    join cs_projects p on p.id = r.project_id and p.code = upper(btrim(p_code)) and not p.archived
   where q.device_hash = cs_private.hash(p.id::text || ':' || p_device)
$$;
revoke execute on function cs_private.participant(text, text, uuid) from public, anon, authenticated;

create function public.cs_ping(p_code text, p_device text, p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; sig jsonb; mine jsonb; v_total int; v_ttl int;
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
  select coalesce(sum(a.score),0) into v_total from cs_answers a join cs_launches l on l.id = a.launch_id
   where a.participant_id = q.id and l.revealed_at is not null;
  return jsonb_build_object('ok', true, 'num', q.num, 'signals', sig, 'answer', mine, 'total', v_total);
end $$;

create function public.cs_signal(p_code text, p_device text, p_run uuid, p_axis int, p_value int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; old cs_signals; v_ttl int;
begin
  if p_axis not between 0 and 2 or p_value not between -1 and 1 or p_axis is null or p_value is null then
    return cs_private.err('input', 'Érvénytelen jelzés.');
  end if;
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  select p.ttl_s into v_ttl from cs_runs r join cs_projects p on p.id = r.project_id where r.id = q.run_id;
  select * into old from cs_signals where participant_id = q.id and axis = p_axis for update;
  if found and old.set_at > clock_timestamp() - interval '1 second' then
    return cs_private.err('rate', 'Egy pillanat…');
  end if;
  insert into cs_signals(participant_id, axis, value, set_at) values (q.id, p_axis, p_value, clock_timestamp())
  on conflict (participant_id, axis) do update set value = excluded.value, set_at = excluded.set_at;
  -- az elemzéshez csak az új (vagy lejárt jelzést megújító) nem semleges jelzés számít
  if p_value <> 0 and (old.participant_id is null or old.value <> p_value or old.set_at <= now() - make_interval(secs => v_ttl)) then
    insert into cs_events(run_id, kind, axis, dir) values (q.run_id, 'signal', p_axis, p_value);
  end if;
  update cs_participants set last_seen = now() where id = q.id;
  return jsonb_build_object('ok', true, 'ttl', v_ttl);
end $$;

create function public.cs_question(p_code text, p_device text, p_run uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; b text := btrim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g'));
begin
  if char_length(b) < 1 then return cs_private.err('input', 'Írd be a kérdésed.'); end if;
  if char_length(b) > 200 then return cs_private.err('input', 'A kérdés legfeljebb 200 karakter lehet.'); end if;
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  select * into q from cs_participants where id = q.id for update;
  if q.last_question_at > now() - interval '15 seconds' then
    return cs_private.err('rate', 'Új kérdést 15 másodpercenként küldhetsz.');
  end if;
  if (select count(*) from cs_questions where run_id = q.run_id and answered_at is null) >= 50 then
    return cs_private.err('full', 'Most túl sok kérdés vár válaszra. Próbáld később.');
  end if;
  insert into cs_questions(run_id, num, body) values (q.run_id, q.num, b);
  update cs_participants set last_question_at = now(), last_seen = now() where id = q.id;
  update cs_runs set last_activity_at = now() where id = q.run_id;
  return jsonb_build_object('ok', true);
end $$;

create function public.cs_quiz_answer(p_code text, p_device text, p_run uuid, p_launch uuid, p_choice int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; l cs_launches; v_score int := 0; n int;
begin
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  select * into l from cs_launches where id = p_launch and run_id = q.run_id and dismissed_at is null;
  if not found or l.revealed_at is not null or now() >= l.ends_at then return cs_private.err('late', 'Ez a kvíz már lezárult.'); end if;
  if p_choice is null or p_choice < 0 or p_choice >= jsonb_array_length(l.options) then return cs_private.err('input', 'Érvénytelen válasz.'); end if;
  if p_choice = l.correct then
    v_score := round(1000 * (1 - 0.5 * least(1, greatest(0, extract(epoch from now() - l.started_at) / l.duration_s))))::int;
  end if;
  insert into cs_answers(launch_id, participant_id, choice, score) values (l.id, q.id, p_choice, v_score) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return cs_private.err('dup', 'Már válaszoltál.'); end if;
  update cs_participants set last_seen = now() where id = q.id;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── oktatói panel ─────────────────────────
create function public.cs_teacher_state(p_token text, p_code text) returns jsonb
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
    'showQr', prj.show_qr, 'ttl', prj.ttl_s, 'warn', prj.warn_pct, 'alert', prj.alert_pct, 'isMaster', cs_private.is_master(p_token),
    'joined', coalesce((select joined_total from cs_runs where id = v_run), 0),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'num', num, 'body', body,
                    'age', extract(epoch from now() - created_at)::int) order by id)
                  from cs_questions where run_id = v_run and answered_at is null), '[]'::jsonb),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'body', z.body, 'options', z.options, 'correct', z.correct,
                    'duration', z.duration_s,
                    'used', exists(select 1 from cs_launches x where x.run_id = v_run and x.quiz_id = z.id)) order by z.position)
                  from cs_quizzes z where z.project_id = prj.id), '[]'::jsonb)
  ) || v_live;
end $$;

create function public.cs_teacher_action(p_token text, p_code text, p_action text, p_arg jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects; v_run uuid; z cs_quizzes;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code)) and not archived;
  if not found or not cs_private.can_teach(p_token, prj.id) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select id into v_run from cs_runs where project_id = prj.id and ended_at is null;

  if p_action = 'show_qr' then
    update cs_projects set show_qr = coalesce((p_arg->>'on')::boolean, false) where id = prj.id;
  elsif p_action = 'answer_question' then
    update cs_questions set answered_at = now() where id = (p_arg->>'id')::bigint and run_id = v_run and answered_at is null;
  elsif p_action = 'start_quiz' then
    select * into z from cs_quizzes where id = (p_arg->>'quiz')::uuid and project_id = prj.id;
    if not found then return cs_private.err('input', 'A kvízkérdés nem található.'); end if;
    v_run := cs_private.open_run(prj.id);
    perform cs_private.dismiss_launches(v_run);
    insert into cs_launches(run_id, quiz_id, body, options, correct, duration_s, ends_at)
    values (v_run, z.id, z.body, z.options, z.correct, z.duration_s, now() + make_interval(secs => z.duration_s));
    update cs_runs set last_activity_at = now() where id = v_run;
  elsif p_action = 'reveal' then
    update cs_launches set revealed_at = now(), ends_at = least(ends_at, now())
     where run_id = v_run and dismissed_at is null and revealed_at is null and correct is not null;
  elsif p_action = 'next' then
    if v_run is not null then perform cs_private.dismiss_launches(v_run); end if;
  elsif p_action = 'end_run' then
    if v_run is not null then perform cs_private.close_run(v_run); end if;
    update cs_projects set show_qr = false where id = prj.id;
  else
    return cs_private.err('input', 'Ismeretlen művelet.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── master ─────────────────────────
create function cs_private.project_json(p cs_projects) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('id', p.id, 'code', p.code, 'title', p.title, 'group', p.group_name, 'hasPin', p.pin_hash is not null,
    'warn', p.warn_pct, 'alert', p.alert_pct, 'min', p.min_count, 'ttl', p.ttl_s, 'hyst', p.hyst_pct, 'archived', p.archived,
    'createdAt', p.created_at, 'updatedAt', p.updated_at)
$$;
revoke execute on function cs_private.project_json(cs_projects) from public, anon, authenticated;

create function public.cs_master_overview(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  perform cs_private.close_stale();
  return jsonb_build_object('ok', true, 'projects', coalesce((
    select jsonb_agg(cs_private.project_json(p) || jsonb_build_object(
      'quizCount', (select count(*) from cs_quizzes z where z.project_id = p.id),
      'runs', (select count(*) from cs_runs r where r.project_id = p.id),
      'participants', (select coalesce(sum(joined_total),0) from cs_runs r where r.project_id = p.id),
      'lastRun', (select max(started_at) from cs_runs r where r.project_id = p.id),
      'live', (select count(*) from cs_participants q join cs_runs r on r.id = q.run_id
                where r.project_id = p.id and r.ended_at is null and q.last_seen > now() - interval '20 seconds')
    ) order by p.archived, p.updated_at desc) from cs_projects p), '[]'::jsonb));
end $$;

create function public.cs_project_get(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into p from cs_projects where id = p_id;
  if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  return jsonb_build_object('ok', true, 'project', cs_private.project_json(p),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'body', body, 'options', options, 'correct', correct, 'duration', duration_s)
                         order by position) from cs_quizzes where project_id = p.id), '[]'::jsonb));
end $$;

create function public.cs_project_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; v_pin text := nullif(p_data->>'pin', '');
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  if v_pin is not null and v_pin !~ '^[0-9]{4,6}$' then return cs_private.err('input', 'Az oktatói PIN 4–6 számjegy legyen.'); end if;
  if p_id is null then
    if v_pin is null then return cs_private.err('input', 'Adj meg oktatói PIN-t (4–6 számjegy).'); end if;
    insert into cs_projects(code, title) values (cs_private.new_code(), left(coalesce(nullif(btrim(p_data->>'title'),''), 'Új munkamenet'), 120)) returning * into p;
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
      pin_hash   = case when v_pin is null then pin_hash else crypt(v_pin, gen_salt('bf', 8)) end,
      updated_at = now()
    where id = p.id returning * into p;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
    if p_id is null then delete from cs_projects where id = p.id; end if;
    return cs_private.err('input', 'Érvénytelen beállítás (a piros küszöb legyen nagyobb a sárgánál, a név legfeljebb 120 karakter).');
  end;
  if v_pin is not null then
    delete from cs_tokens where project_id = p.id;
    delete from cs_attempts where scope = 'user:' || lower(p.code);
  end if;
  return jsonb_build_object('ok', true, 'project', cs_private.project_json(p));
end $$;

create function public.cs_quizzes_save(p_token text, p_id uuid, p_quizzes jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare item jsonb; i int := 0; v_opts jsonb; v_correct int; v_body text; v_dur int; v_id uuid; keep uuid[] := '{}';
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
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

create function public.cs_project_action(p_token text, p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; n cs_projects; r uuid;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into p from cs_projects where id = p_id for update;
  if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if p_action = 'duplicate' then
    insert into cs_projects(code, title, group_name, pin_hash, warn_pct, alert_pct, min_count, ttl_s, hyst_pct)
    values (cs_private.new_code(), left(p.title, 108) || ' (másolat)', p.group_name, p.pin_hash, p.warn_pct, p.alert_pct, p.min_count, p.ttl_s, p.hyst_pct)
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

create function public.cs_analytics(p_token text, p_days int default 30, p_project uuid default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_from timestamptz; v_first date; v_today date := (now() at time zone 'Europe/Budapest')::date; result jsonb;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  perform cs_private.close_stale();
  if p_days is null or p_days <= 0 then
    select min((started_at at time zone 'Europe/Budapest')::date) into v_first from cs_runs where p_project is null or project_id = p_project;
    v_first := coalesce(v_first, v_today);
  else
    v_first := v_today - (least(p_days, 730) - 1);
  end if;
  v_from := v_first::timestamp at time zone 'Europe/Budapest';

  with runs as materialized (
    select r.id, r.project_id, p.title, p.group_name, p.code, r.started_at, r.ended_at,
           (r.started_at at time zone 'Europe/Budapest')::date as day, cs_private.run_stats(r.id) as s
      from cs_runs r join cs_projects p on p.id = r.project_id
     where r.started_at >= v_from and (p_project is null or r.project_id = p_project)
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
      'projects', (select count(*) from cs_projects where not archived and (p_project is null or id = p_project)),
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

create function public.cs_run_detail(p_token text, p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r cs_runs; p cs_projects;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into r from cs_runs where id = p_run;
  if not found then return cs_private.err('nocode', 'A munkamenet nem található.'); end if;
  select * into p from cs_projects where id = r.project_id;
  return jsonb_build_object('ok', true, 'title', p.title, 'started', r.started_at, 'ended', r.ended_at, 'stats', cs_private.run_stats(r.id),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('t', minute, 'connected', connected,
                    'v', jsonb_build_array(n0, p0, n1, p1, n2, p2)) order by minute) from cs_timeline where run_id = r.id), '[]'::jsonb));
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
