-- CLASSonar v0.3 (2026-12-01) – a 001 utáni módosítások
-- 1) A minimum a CSATLAKOZOTT hallgatókra vonatkozik (korábban az azonos irányú jelzésekre).
-- 2) Kérdésmoderálás: alapértelmezetten csak az oktató által kivetített kérdés látszik a vásznon.
-- 3) Kvíz azonnali lezárása; a legutóbb megválaszolt kérdések az oktatói panelen.
-- Más alkalmazás objektumaihoz ez a migráció nem nyúl.

alter table public.cs_projects  add column moderate boolean not null default true;
alter table public.cs_questions add column shown_at timestamptz;

create or replace function cs_private.compute(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r cs_runs; p cs_projects;
  v_conn int; v_low boolean; a int; d int; c int; pct numeric; raw int; prev int; lvl int;
  counts int[] := array[0,0,0,0,0,0];
  axes jsonb := '[]'::jsonb; v_levels jsonb := '{}'::jsonb;
  ax_level int; ax_dir int; ax_pct numeric; ax jsonb;
  top_axis int; top_dir int; top_level int := 0; top_pct numeric := 0;
begin
  select * into r from cs_runs where id = p_run for update;
  select * into p from cs_projects where id = r.project_id;
  select count(*) into v_conn from cs_participants where run_id = p_run and last_seen > now() - interval '20 seconds';

  -- kevés jelző: ha a csatlakozottak száma a minimum alatt van, nincs jelzés
  v_low := v_conn < p.min_count;

  for a in 0..2 loop
    ax_level := 0; ax_dir := 0; ax_pct := 0; ax := '{}'::jsonb;
    foreach d in array array[-1,1] loop
      select count(*) into c from cs_signals s join cs_participants q on q.id = s.participant_id
        where q.run_id = p_run and q.last_seen > now() - interval '20 seconds'
          and s.axis = a and s.value = d and s.set_at > now() - make_interval(secs => p.ttl_s);
      pct := case when v_conn > 0 then round(c * 100.0 / v_conn, 1) else 0 end;
      raw := case when not v_low and pct >= p.alert_pct then 2
                  when not v_low and pct >= p.warn_pct then 1 else 0 end;
      prev := coalesce((r.levels->>(a || ':' || d))::int, 0);
      lvl := raw;
      if prev > raw and c > 0 and not v_low then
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

  return jsonb_build_object('connected', v_conn, 'low', v_low, 'axes', axes,
    'th', jsonb_build_object('warn', p.warn_pct, 'alert', p.alert_pct, 'min', p.min_count),
    'top', case when top_level > 0 then jsonb_build_object('axis', top_axis, 'dir', top_dir, 'level', top_level) end);
end $$;

create or replace function cs_private.live(p_project cs_projects) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_run uuid; l cs_launches; st jsonb; quiz jsonb; question jsonb; res jsonb; top3 jsonb; v_more int;
begin
  select id into v_run from cs_runs where project_id = p_project.id and ended_at is null;
  if v_run is null then
    return jsonb_build_object('run', null, 'connected', 0, 'low', true, 'axes', null, 'top', null, 'quiz', null, 'question', null,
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

  return st || jsonb_build_object('run', v_run, 'quiz', quiz, 'question', question);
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
    'showQr', prj.show_qr, 'ttl', prj.ttl_s, 'warn', prj.warn_pct, 'alert', prj.alert_pct, 'isMaster', cs_private.is_master(p_token), 'moderate', prj.moderate,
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

create or replace function public.cs_teacher_action(p_token text, p_code text, p_action text, p_arg jsonb default '{}'::jsonb) returns jsonb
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
  elsif p_action = 'show_question' then
    -- egyszerre egy kérdés látható a vásznon
    update cs_questions set shown_at = case when id = (p_arg->>'id')::bigint and coalesce((p_arg->>'on')::boolean, false) then now() end
     where run_id = v_run and answered_at is null;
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

create or replace function cs_private.project_json(p cs_projects) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('id', p.id, 'code', p.code, 'title', p.title, 'group', p.group_name, 'hasPin', p.pin_hash is not null,
    'warn', p.warn_pct, 'alert', p.alert_pct, 'min', p.min_count, 'ttl', p.ttl_s, 'hyst', p.hyst_pct, 'moderate', p.moderate, 'archived', p.archived,
    'createdAt', p.created_at, 'updatedAt', p.updated_at)
$$;

create or replace function public.cs_project_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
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
      moderate   = coalesce((p_data->>'moderate')::boolean, moderate),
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

create or replace function public.cs_project_action(p_token text, p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p cs_projects; n cs_projects; r uuid;
begin
  if not cs_private.is_master(p_token) then return cs_private.err('auth', 'Jelentkezz be újra.'); end if;
  select * into p from cs_projects where id = p_id for update;
  if not found then return cs_private.err('nocode', 'Az alprojekt nem található.'); end if;
  if p_action = 'duplicate' then
    insert into cs_projects(code, title, group_name, pin_hash, warn_pct, alert_pct, min_count, ttl_s, hyst_pct, moderate)
    values (cs_private.new_code(), left(p.title, 108) || ' (másolat)', p.group_name, p.pin_hash, p.warn_pct, p.alert_pct, p.min_count, p.ttl_s, p.hyst_pct, p.moderate)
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
