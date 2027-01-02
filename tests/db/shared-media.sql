\set ON_ERROR_STOP on
-- These assets are API identities, not legacy R2 rows. The signed preview
-- never enters the database; only the server's published projection does.
insert into public.mybrain_editors values ('11111111-1111-4111-8111-111111111111');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.mybrain_save_draft('dac00000-0000-4000-8000-000000000001',0,'Shared post',
    '[{"type":"paragraph","children":[{"type":"video","props":{"url":"/dextery-media/dac00000-0000-4000-8000-000000000090"}}]}]');
select pg_temp.expect_error($q$select public.mybrain_publish('dac00000-0000-4000-8000-000000000001',1,'publish')$q$, '23514');
select pg_temp.expect_error($q$select public.mybrain_commit_shared_post('dac00000-0000-4000-8000-000000000001',1,'publish',null,'{}')$q$, '42501');
select pg_temp.expect_error($q$select * from public.mybrain_shared_post_operations$q$, '42501');
reset role;

set role service_role;
insert into public.mybrain_shared_post_operations(id,post_id,asset_ids)
values ('dac00000-0000-4000-8000-000000000010','dac00000-0000-4000-8000-000000000001',array['dac00000-0000-4000-8000-000000000090'::uuid]);
select pg_temp.expect_error($q$select public.mybrain_commit_shared_post('dac00000-0000-4000-8000-000000000001',1,'publish',
    'dac00000-0000-4000-8000-000000000010','{"/dextery-media/dac00000-0000-4000-8000-000000000091":{"playbackUrl":"wrong asset"}}')$q$, '23514');
select public.mybrain_commit_shared_post('dac00000-0000-4000-8000-000000000001',1,'publish',
    'dac00000-0000-4000-8000-000000000010','{"/dextery-media/dac00000-0000-4000-8000-000000000090":{"playbackUrl":"https://media.dextery.dev/public/mybrain/dac00000-0000-4000-8000-000000000090/generation/master.m3u8"}}');
reset role;

set role anon;
select pg_temp.assert_true((select state = 'published' and shared_media <> '{}' from public.mybrain_publications
    where id = 'dac00000-0000-4000-8000-000000000001'), 'server committed matching public projection');
reset role;
set role authenticated;
select pg_temp.expect_error($q$select public.mybrain_publish('dac00000-0000-4000-8000-000000000001',2,'hide')$q$, '42501');
reset role;

set role service_role;
select pg_temp.expect_error($q$select public.mybrain_commit_shared_post('dac00000-0000-4000-8000-000000000001',1,'hide',null,'{}')$q$, '40001');
select public.mybrain_commit_shared_post('dac00000-0000-4000-8000-000000000001',2,'hide',null,'{}');
select pg_temp.assert_true((select state = 'retired' from public.mybrain_shared_post_operations
    where id = 'dac00000-0000-4000-8000-000000000010'), 'hide records a durable original-placement withdrawal');
select pg_temp.assert_true((select state = 'hidden' and document is null and shared_media = '{}' from public.mybrain_publications
    where id = 'dac00000-0000-4000-8000-000000000001'), 'hide removes shared sources from the anonymous projection');
reset role;
delete from public.mybrain_editors;
