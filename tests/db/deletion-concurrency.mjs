import { execFileSync, spawn } from 'node:child_process';

// Two real PostgreSQL sessions, synthetic IDs only. Handshake on a held lock
// rather than timing sleeps, so this exercises both serial orders deterministically.
export async function testDeletionConcurrency(container) {
    const args = ['exec', '-i', container, 'psql', '-X', '-qAt', '-h', '127.0.0.1', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'];
    const editor = `set role authenticated; set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';`;
    const document = `'[{"type":"paragraph"}]'`;
    execFileSync('docker', args, { input: `insert into public.mybrain_editors values ('11111111-1111-4111-8111-111111111111');` });
    function session(sql, marker) {
        const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], signal: AbortSignal.timeout(15_000) });
        let output = '', errors = '', reached = false, resolveMarker, rejectMarker;
        const ready = new Promise((resolve, reject) => { resolveMarker = resolve; rejectMarker = reject; });
        child.stdout.on('data', (data) => {
            output += data;
            if (!reached && output.includes(marker)) { reached = true; resolveMarker(); }
        });
        child.stderr.on('data', (data) => { errors += data; });
        const done = new Promise((resolve, reject) => {
            child.on('error', (error) => { rejectMarker(error); reject(error); });
            child.on('exit', (code) => {
                const error = new Error(`Concurrent database session failed (${code}): ${errors}`);
                if (!reached) rejectMarker(error);
                if (code) reject(error); else resolve(output);
            });
        });
        // Attach handlers before awaiting the handshake to avoid unhandled errors.
        void done.catch(() => {});
        child.stdin.write(sql);
        return { ready, done, end: (sql = '') => { if (!child.stdin.writableEnded) child.stdin.end(sql); } };
    }
    for (const deletionFirst of [true, false]) {
        const id = deletionFirst ? 'f1111111-1111-4111-8111-111111111111' : 'f2222222-2222-4222-8222-222222222222';
        execFileSync('docker', args, { input: `${editor} select public.mybrain_save_draft('${id}',0,'Race',${document});` });
        const mutation = deletionFirst
            ? `select public.mybrain_delete_post('${id}',1,'Race');`
            : `select public.mybrain_save_draft('${id}',1,'Newer',${document});`;
        const holder = session(`begin; ${editor} ${mutation}\n\\echo HOLDER_READY\n`, 'HOLDER_READY');
        let contender;
        try {
            await holder.ready;
            const losingMutation = deletionFirst
                ? `perform public.mybrain_save_draft('${id}',0,'Retry',${document});`
                : `perform public.mybrain_delete_post('${id}',1,'Race');`;
            contender = session(`${editor}
                do $$ begin
                    if pg_try_advisory_xact_lock(hashtextextended('${id}',0)) then raise exception 'Expected held identity lock'; end if;
                end $$;
                \\echo CONTENDER_READY
                do $$ begin
                    begin ${losingMutation}
                    exception when serialization_failure then return; end;
                    raise exception 'Expected revision/deletion conflict';
                end $$;
                `, 'CONTENDER_READY');
            await contender.ready;
            holder.end('commit;\n');
            contender.end();
            await Promise.all([holder.done, contender.done]);
        } finally {
            holder.end('rollback;\n');
            contender?.end();
        }
        const assertion = deletionFirst
            ? `not exists (select 1 from public.mybrain_drafts where id='${id}') and exists (select 1 from mybrain_private.deleted_posts where id='${id}')`
            : `exists (select 1 from public.mybrain_drafts where id='${id}' and title='Newer' and revision=2) and not exists (select 1 from mybrain_private.deleted_posts where id='${id}')`;
        execFileSync('docker', args, { input: `do $$ begin if not (${assertion}) then raise exception 'Concurrent deletion invariant failed'; end if; end $$;` });
    }
    console.log('Concurrent delete/save and save/delete lock-order checks passed.');
}
