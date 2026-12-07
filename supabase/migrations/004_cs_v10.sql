-- CLASSonar v0.10 (2026-12-07) – új kérdéstípusok: szófelhő, skála, nyílt szöveg, rangsorolás
-- Új: cs_polls (szerkesztett kérdések), cs_poll_launches (indított kérdés), cs_poll_answers (névtelen válaszok).
-- A válaszok a munkamenet lezárásakor törlődnek (a résztvevőkkel együtt); az összesítésben csak számok és a szófelhő szavai maradnak.
-- Más alkalmazás objektumaihoz ez a migráció nem nyúl (kizárólag cs_ előtagú objektumok).

create table public.cs_polls (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cs_projects(id) on delete cascade,
  position   int not null,
  kind       text not null check (kind in ('cloud','scale','open','rank')),
  body       text not null check (char_length(body) between 1 and 200),
  config     jsonb not null default '{}'::jsonb
);
create index cs_polls_project_idx on public.cs_polls(project_id, position);

create table public.cs_poll_launches (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references public.cs_runs(id) on delete cascade,
  poll_id      uuid references public.cs_polls(id) on delete set null,
  kind         text not null,
  body         text not null,
  config       jsonb not null default '{}'::jsonb,
  started_at   timestamptz not null default now(),
  closed_at    timestamptz,
  dismissed_at timestamptz,
  hidden_words jsonb not null default '[]'::jsonb,
  result       jsonb
);
create index cs_poll_launches_run_idx on public.cs_poll_launches(run_id, started_at desc);
create index cs_poll_launches_poll_idx on public.cs_poll_launches(poll_id);

create table public.cs_poll_answers (
  id             bigint generated always as identity primary key,
  launch_id      uuid not null references public.cs_poll_launches(id) on delete cascade,
  participant_id bigint not null references public.cs_participants(id) on delete cascade,
  val            jsonb not null,
  hidden         boolean not null default false,
  created_at     timestamptz not null default now(),
  unique (launch_id, participant_id)
);
create index cs_poll_answers_participant_idx on public.cs_poll_answers(participant_id);

do $$
declare t text;
begin
  foreach t in array array['cs_polls','cs_poll_launches','cs_poll_answers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ───────────────────────── eredmény-összesítés ─────────────────────────
create function cs_private.poll_result(p_launch uuid, p_admin boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare l cs_poll_launches; r jsonb; mx int; m int; n int;
begin
  select * into l from cs_poll_launches where id = p_launch;
  if not found then return null; end if;
  if l.result is not null then return l.result; end if;
  select count(*) into n from cs_poll_answers where launch_id = l.id;
  r := jsonb_build_object('n', n,
        'participants', (select count(*) from cs_participants p where p.run_id = l.run_id));
  if l.kind = 'cloud' then
    r := r || jsonb_build_object('words', coalesce((
      select jsonb_agg(jsonb_build_object('w', x.w, 'k', x.k, 'n', x.c, 'hidden', x.hid) order by x.c desc, x.w)
        from (select s.k, mode() within group (order by s.lw) as w, count(*) as c,
                     (s.k in (select jsonb_array_elements_text(l.hidden_words))) as hid
                from (select translate(lower(btrim(t)), 'áéíóöőúüű', 'aeioouuuu') as k, lower(btrim(t)) as lw
                        from cs_poll_answers a, jsonb_array_elements_text(a.val) t where a.launch_id = l.id) s
               group by s.k order by count(*) desc limit 80) x
       where p_admin or not x.hid), '[]'::jsonb));
  elsif l.kind = 'scale' then
    mx := coalesce((l.config->>'max')::int, 5);
    r := r || jsonb_build_object('counts', (select jsonb_agg((select count(*) from cs_poll_answers a where a.launch_id = l.id and (a.val#>>'{}')::int = g.i) order by g.i)
                                              from generate_series(1, mx) g(i)),
                                 'avg', (select round(avg((a.val#>>'{}')::numeric), 2) from cs_poll_answers a where a.launch_id = l.id));
  elsif l.kind = 'open' then
    r := r || jsonb_build_object('pending', (select count(*) from cs_poll_answers a where a.launch_id = l.id and a.hidden),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 't', x.val#>>'{}', 'hidden', x.hidden) order by x.id desc)
                           from (select * from cs_poll_answers a where a.launch_id = l.id and (p_admin or not a.hidden) order by a.id desc limit 80) x), '[]'::jsonb));
  elsif l.kind = 'rank' then
    m := jsonb_array_length(l.config->'items');
    r := r || jsonb_build_object('avg', (select jsonb_agg((select round(avg(q.pos)::numeric, 2)
                                                             from (select o.ord as pos from cs_poll_answers a, jsonb_array_elements_text(a.val) with ordinality o(v, ord)
                                                                    where a.launch_id = l.id and o.v::int = g.i) q) order by g.i)
                                            from generate_series(0, m - 1) g(i)));
  end if;
  return r;
end $$;

create or replace function cs_private.dismiss_launches(p_run uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  update cs_launches set result = cs_private.launch_result(id), dismissed_at = now()
   where run_id = p_run and dismissed_at is null;
  -- a nyílt szövegek nem kerülnek az összesítésbe, csak a darabszám
  update cs_poll_launches set result = case when kind = 'open' then cs_private.poll_result(id) - 'items' else cs_private.poll_result(id) end,
         closed_at = coalesce(closed_at, now()), dismissed_at = now()
   where run_id = p_run and dismissed_at is null;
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
    'polls', (select coalesce(jsonb_agg(jsonb_build_object('poll', l.poll_id, 'kind', l.kind, 'body', l.body,
                   'result', cs_private.poll_result(l.id)) order by l.started_at), '[]'::jsonb)
                from cs_poll_launches l where l.run_id = r.id)
  ))
  from cs_runs r where r.id = p_run
$$;

create or replace function cs_private.live(p_project cs_projects) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_run uuid; l cs_launches; pl cs_poll_launches; poll jsonb; st jsonb; quiz jsonb; question jsonb; res jsonb; top3 jsonb; v_more int;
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

  return st || jsonb_build_object('run', v_run, 'quiz', quiz, 'poll', poll, 'question', question);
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
  return jsonb_build_object('ok', true, 'num', q.num, 'signals', sig, 'answer', mine, 'pollAnswer', pmine, 'total', v_total);
end $$;

create function public.cs_poll_answer(p_code text, p_device text, p_run uuid, p_launch uuid, p_val jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare q cs_participants; l cs_poll_launches; v jsonb; t text; w text; mx int; m int; hid boolean := false; n int; seen text[] := '{}';
begin
  q := cs_private.participant(p_code, p_device, p_run);
  if q.id is null then return cs_private.err('closed', 'Az óra lezárult.'); end if;
  select * into l from cs_poll_launches where id = p_launch and run_id = q.run_id and dismissed_at is null;
  if not found or l.closed_at is not null then return cs_private.err('late', 'Ez a kérdés már lezárult.'); end if;
  if l.kind = 'cloud' then
    if jsonb_typeof(p_val) <> 'array' or jsonb_array_length(p_val) not between 1 and 3 then return cs_private.err('input', 'Legfeljebb 3 szót küldhetsz.'); end if;
    v := '[]'::jsonb;
    for t in select jsonb_array_elements_text(p_val) loop
      w := btrim(regexp_replace(t, '\s+', ' ', 'g'));
      if char_length(w) not between 1 and 24 or w !~ '^[[:alpha:][:digit:] .''’-]+$' then return cs_private.err('input', 'Egy szó legfeljebb 24 karakter lehet (betű, szám, kötőjel).'); end if;
      if not (lower(w) = any(seen)) then seen := seen || lower(w); v := v || to_jsonb(w); end if;
    end loop;
  elsif l.kind = 'scale' then
    mx := coalesce((l.config->>'max')::int, 5);
    if jsonb_typeof(p_val) <> 'number' or (p_val#>>'{}') !~ '^[0-9]{1,2}$' or (p_val#>>'{}')::int not between 1 and mx then return cs_private.err('input', 'Érvénytelen érték.'); end if;
    v := p_val;
  elsif l.kind = 'open' then
    if jsonb_typeof(p_val) <> 'string' then return cs_private.err('input', 'Írd be a válaszod.'); end if;
    t := btrim(regexp_replace(p_val#>>'{}', '\s+', ' ', 'g'));
    if char_length(t) < 1 then return cs_private.err('input', 'Írd be a válaszod.'); end if;
    if char_length(t) > 250 then return cs_private.err('input', 'A válasz legfeljebb 250 karakter lehet.'); end if;
    v := to_jsonb(t);
    select p.moderate into hid from cs_runs r join cs_projects p on p.id = r.project_id where r.id = q.run_id;
  elsif l.kind = 'rank' then
    m := jsonb_array_length(l.config->'items');
    if jsonb_typeof(p_val) <> 'array' or jsonb_array_length(p_val) <> m
       or exists(select 1 from jsonb_array_elements_text(p_val) e where e !~ '^[0-9]{1,2}$' or e::int >= m)
       or (select count(distinct e) from jsonb_array_elements_text(p_val) e) <> m then return cs_private.err('input', 'Érvénytelen sorrend.'); end if;
    v := p_val;
  else
    return cs_private.err('input', 'Ismeretlen kérdéstípus.');
  end if;
  insert into cs_poll_answers(launch_id, participant_id, val, hidden) values (l.id, q.id, v, coalesce(hid, false)) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return cs_private.err('dup', 'Már válaszoltál.'); end if;
  update cs_participants set last_seen = now() where id = q.id;
  update cs_runs set last_activity_at = now() where id = q.run_id;
  return jsonb_build_object('ok', true);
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
  if v_live->'poll' is not null and v_live->'poll' <> 'null'::jsonb then
    v_live := jsonb_set(v_live, '{poll,result}', coalesce(cs_private.poll_result((v_live#>>'{poll,id}')::uuid, true), 'null'::jsonb));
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
    'polls', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'kind', z.kind, 'body', z.body, 'config', z.config,
                    'used', exists(select 1 from cs_poll_launches x where x.run_id = v_run and x.poll_id = z.id)) order by z.position)
                  from cs_polls z where z.project_id = prj.id), '[]'::jsonb),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'body', z.body, 'options', z.options, 'correct', z.correct,
                    'duration', z.duration_s,
                    'used', exists(select 1 from cs_launches x where x.run_id = v_run and x.quiz_id = z.id)) order by z.position)
                  from cs_quizzes z where z.project_id = prj.id), '[]'::jsonb)
  ) || v_live;
end $$;

create or replace function public.cs_teacher_action(p_token text, p_code text, p_action text, p_arg jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prj cs_projects; v_run uuid; z cs_quizzes; pz cs_polls; v_key text;
begin
  select * into prj from cs_projects where code = upper(btrim(p_code)) and not archived;
  if not found or not cs_private.can_teach(p_token, prj.id) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select id into v_run from cs_runs where project_id = prj.id and ended_at is null;

  if p_action = 'show_qr' then
    update cs_projects set show_qr = coalesce((p_arg->>'on')::boolean, false) where id = prj.id;
  elsif p_action = 'answer_question' then
    update cs_questions set answered_at = now() where id = (p_arg->>'id')::bigint and run_id = v_run and answered_at is null;
  elsif p_action = 'show_question' then
    -- egyszerre egy kérdés látható a vásznon
    update cs_questions set shown_at = case when id = (p_arg->>'id')::bigint and coalesce((p_arg->>'on')::boolean, false) then now() end
     where run_id = v_run and answered_at is null;
  elsif p_action = 'start_poll' then
    select * into pz from cs_polls where id = (p_arg->>'poll')::uuid and project_id = prj.id;
    if not found then return cs_private.err('input', 'A kérdés nem található.'); end if;
    v_run := cs_private.open_run(prj.id);
    perform cs_private.dismiss_launches(v_run);
    insert into cs_poll_launches(run_id, poll_id, kind, body, config) values (v_run, pz.id, pz.kind, pz.body, pz.config);
    update cs_runs set last_activity_at = now() where id = v_run;
  elsif p_action = 'close_poll' then
    update cs_poll_launches set closed_at = now() where run_id = v_run and dismissed_at is null and closed_at is null;
  elsif p_action in ('poll_hide', 'poll_show') then
    update cs_poll_answers set hidden = (p_action = 'poll_hide')
     where id = (p_arg->>'id')::bigint and launch_id in (select id from cs_poll_launches where run_id = v_run and dismissed_at is null);
  elsif p_action = 'poll_show_all' then
    update cs_poll_answers set hidden = false
     where launch_id in (select id from cs_poll_launches where run_id = v_run and dismissed_at is null);
  elsif p_action in ('poll_hide_word', 'poll_show_word') then
    v_key := left(coalesce(p_arg->>'k', ''), 40);
    update cs_poll_launches set hidden_words = case when p_action = 'poll_hide_word'
             then (case when hidden_words ? v_key then hidden_words else hidden_words || to_jsonb(v_key) end) else hidden_words - v_key end
     where run_id = v_run and dismissed_at is null;
  elsif p_action = 'close_quiz' then
    update cs_launches set ends_at = now()
     where run_id = v_run and dismissed_at is null and revealed_at is null and ends_at > now();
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
                         order by position) from cs_quizzes where project_id = p.id), '[]'::jsonb),
    'polls', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'body', body, 'config', config)
                         order by position) from cs_polls where project_id = p.id), '[]'::jsonb));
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
    insert into cs_polls(project_id, position, kind, body, config)
    select n.id, position, kind, body, config from cs_polls where project_id = p.id;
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

create function public.cs_polls_save(p_token text, p_id uuid, p_polls jsonb) returns jsonb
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
  return public.cs_project_get(p_token, p_id);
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
