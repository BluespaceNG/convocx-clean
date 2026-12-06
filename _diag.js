const { Client } = require("pg");
const c = new Client({ host:"127.0.0.1", port:54329, user:"paperclip", database:"paperclip", connectionTimeoutMillis:8000 });
(async () => {
  await c.connect();
  const q = async (sql, params=[]) => { try { return (await c.query(sql, params)).rows; } catch(e){ return [{err:e.message}]; } };
  console.log("== backends ==");
  console.log(await q(`select count(*) total, count(*) filter(where state<>$1) active, count(*) filter(where wait_event_type is not null) waiting from pg_stat_activity where backend_type=$2`, ["idle","client backend"]));
  console.log("== long active ==");
  (await q(`select pid, now-query_start as qry_age, state, wait_event_type wet, wait_event we, left(query,100) q from pg_stat_activity where state<>$1 and pid<>pg_backend_pid() and query not ilike $2 order by query_start limit 15`, ["idle","%pg_stat_activity%"])).forEach(r=>console.log(r.pid, JSON.stringify(r.qry_age), r.state, r.wet, r.we, r.q));
  console.log("== waiting locks ==");
  (await q(`select pid, mode, granted, relation::regclass rel from pg_locks where not granted`)).forEach(r=>console.log(r));
  console.log("== bloat (top by dead tuples) ==");
  (await q(`select relname, n_live_tup live, n_dead_tup dead, last_autovacuum lav, last_manual_vacuum lmv, pg_size_pretty(pg_total_relation_size(relid)) sz from pg_stat_user_tables order by n_dead_tup desc limit 12`)).forEach(r=>console.log(r.relname, "live",r.live,"dead",r.dead,"sz",r.sz,"lav",r.lav));
  await c.end();
})().catch(e=>{console.log("FATAL",e.message); process.exit(1)});
