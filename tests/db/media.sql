-- Synthetic metadata only; no R2 calls. Existing helpers/users come from publishing.sql.
insert into public.mybrain_editors values ('11111111-1111-4111-8111-111111111111');
select pg_temp.assert_true(not has_function_privilege('anon','public.mybrain_media_inventory()','execute'), 'anonymous inventory denied');
select pg_temp.assert_true(not has_function_privilege('authenticated','public.mybrain_finish_media_delete(uuid,uuid)','execute'), 'editor cannot attest removal');
select pg_temp.assert_true(not has_function_privilege('authenticated','public.mybrain_finish_media_job(uuid,uuid,text)','execute'), 'editor cannot attest sealed bytes');
select pg_temp.assert_true(not has_function_privilege('authenticated','public.mybrain_attest_media_ownership(uuid,text)','execute'), 'editor cannot attest storage ownership');
select pg_temp.assert_true((select not enabled from mybrain_private.media_removal_control), 'removal gate defaults closed');
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.expect_error('select public.mybrain_media_inventory()', '42501');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('cccccccc-cccc-4ccc-8ccc-cccccccccccc',1,gen_random_uuid())$q$, '42501');
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_reserve_media('77777777-7777-4777-8777-777777777777',10,'image/png');
reset role;
set role service_role;
select public.mybrain_attest_media_ownership('77777777-7777-4777-8777-777777777777',repeat('a',64));
reset role;
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_begin_media_job('77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888');
reset role;
set role service_role;
select public.mybrain_finish_media_job('77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888',repeat('a',64));
reset role;
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%capability%', 'signed PUT capability blocks removal');
update public.mybrain_media set upload_expires_at=now()-interval '1 minute' where id='77777777-7777-4777-8777-777777777777';
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%disabled%', 'otherwise eligible removal remains gated');
-- Explicitly enable ONLY this isolated synthetic database.
update mybrain_private.media_removal_control set enabled=true;
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) is null, 'complete unused never-public upload eligible');
select pg_temp.assert_true((select ever_public from public.mybrain_media where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'), 'publication/withdrawal preserves derivative history');
update public.mybrain_media set ownership_verified=true where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc')) like '%Previously published%', 'native derivatives protect prior publication');

-- Untracked legacy metadata must not become eligible merely by being unreferenced.
insert into public.mybrain_media(id,upload_key,object_key,content_type,size_bytes,state,sha256)
    values('99999999-9999-4999-8999-999999999999','incoming/99999999-9999-4999-8999-999999999999','originals/99999999-9999-4999-8999-999999999999.png','image/png',10,'ready',repeat('a',64));
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='99999999-9999-4999-8999-999999999999')) like '%incomplete%', 'untracked ownership/history protected');

set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_save_draft('66666666-6666-4666-8666-666666666666',0,'Saved private use',
    '[{"type":"paragraph","children":[{"type":"image","props":{"url":"/media/77777777-7777-4777-8777-777777777777"}}]}]');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('77777777-7777-4777-8777-777777777777',4,gen_random_uuid())$q$, '40001');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('77777777-7777-4777-8777-777777777777',(select revision from public.mybrain_media where id='77777777-7777-4777-8777-777777777777'),gen_random_uuid())$q$, '40001');
select pg_temp.assert_true((select value->'uses' @> '[{"title":"Saved private use","source":"Saved draft"}]' from jsonb_array_elements(public.mybrain_media_inventory()) where value->>'id'='77777777-7777-4777-8777-777777777777'), 'inventory includes nested saved uses');
select public.mybrain_save_draft('66666666-6666-4666-8666-666666666666',1,'Encoded private link',
    '[{"type":"paragraph","content":[{"type":"link","href":"/media/%377777777-7777-4777-8777-777777777777","content":[]}]}]');
reset role;
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%Used by%', 'encoded links protect saved use');
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_save_draft('66666666-6666-4666-8666-666666666666',2,'No saved use','[{"type":"paragraph"}]');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('77777777-7777-4777-8777-777777777777',3,gen_random_uuid())$q$, '40001');
select public.mybrain_begin_media_job('77777777-7777-4777-8777-777777777777','55555555-5555-4555-8555-555555555555');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('77777777-7777-4777-8777-777777777777',(select revision from public.mybrain_media where id='77777777-7777-4777-8777-777777777777'),gen_random_uuid())$q$, '40001');
reset role;
update public.mybrain_drafts set document='[]' where id='66666666-6666-4666-8666-666666666666';
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%job%', 'uncertain jobs remain protective with incomplete references');
update public.mybrain_drafts set document='[{"type":"paragraph"}]' where id='66666666-6666-4666-8666-666666666666';
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%job%', 'uncertain job blocks cleanup');
set role service_role;
select public.mybrain_finish_media_job('77777777-7777-4777-8777-777777777777','55555555-5555-4555-8555-555555555555',repeat('a',64));
reset role;
update public.mybrain_drafts set document='[]' where id='66666666-6666-4666-8666-666666666666';
select pg_temp.assert_true(mybrain_private.media_removal_reason((select m from public.mybrain_media m where id='77777777-7777-4777-8777-777777777777')) like '%incomplete%', 'malformed saved reference inventory blocks removal');
update public.mybrain_drafts set document='[{"type":"paragraph"}]' where id='66666666-6666-4666-8666-666666666666';

-- Claim using the fresh inventory revision, then prove all reference/job writers
-- are denied before physical removal. The metadata/audit survives completion.
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_claim_media_delete('77777777-7777-4777-8777-777777777777',
    (select revision from public.mybrain_media where id='77777777-7777-4777-8777-777777777777'),'44444444-4444-4444-8444-444444444444');
select pg_temp.expect_error($q$select public.mybrain_save_draft('66666666-6666-4666-8666-666666666666',3,'Stale attachment','[{"type":"image","props":{"url":"/media/77777777-7777-4777-8777-777777777777"}}]')$q$, '40001');
select pg_temp.expect_error($q$select public.mybrain_save_draft('66666666-6666-4666-8666-666666666666',3,'Encoded stale attachment','[{"type":"image","props":{"url":"/media/%377777777-7777-4777-8777-777777777777"}}]')$q$, '40001');
select pg_temp.expect_error($q$select public.mybrain_begin_media_job('77777777-7777-4777-8777-777777777777',gen_random_uuid())$q$, '40001');
select pg_temp.expect_error($q$select public.mybrain_media_upload_lease('77777777-7777-4777-8777-777777777777',now()+interval '1 hour')$q$, '40001');
reset role;
set role service_role;
select pg_temp.expect_error($q$select public.mybrain_finish_media_delete('77777777-7777-4777-8777-777777777777',gen_random_uuid())$q$, '40001');
select public.mybrain_finish_media_delete('77777777-7777-4777-8777-777777777777','44444444-4444-4444-8444-444444444444');
reset role;
select pg_temp.assert_true((select removal_state='deleted' and deleted_at is not null and deleted_by='11111111-1111-4111-8111-111111111111' and sha256=repeat('a',64) from public.mybrain_media where id='77777777-7777-4777-8777-777777777777'), 'removal audit and original identity retained');
-- Nested videos are private until explicitly published as matching, ready media.
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.expect_error($q$select public.mybrain_reserve_media(gen_random_uuid(),10,'video/mp4')$q$, '42501');
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select pg_temp.expect_error($q$select public.mybrain_reserve_media(gen_random_uuid(),104857601,'video/webm')$q$, '23514');
select pg_temp.expect_error($q$select public.mybrain_reserve_media(gen_random_uuid(),20971521,'image/png')$q$, '23514');
select pg_temp.expect_error($q$select public.mybrain_reserve_media(gen_random_uuid(),10,'video/quicktime')$q$, '23514');
select public.mybrain_reserve_media('33333333-1234-4333-8333-333333333333',104857600,'video/mp4');
select pg_temp.expect_error($q$select public.mybrain_save_draft(gen_random_uuid(),0,'URL','[{"type":"video","props":{"url":"https://example.org/movie.mp4"}}]')$q$, '23514');
select public.mybrain_save_draft('44444444-1234-4444-8444-444444444444',0,'Film',
    '[{"type":"paragraph","children":[{"type":"video","props":{"url":"/media/33333333-1234-4333-8333-333333333333"}}]}]');
select pg_temp.expect_error($q$select public.mybrain_publish('44444444-1234-4444-8444-444444444444',1,'publish')$q$, '23514');
reset role;
update public.mybrain_media set state='ready',sha256=repeat('a',64),ownership_verified=true,storage_scope=repeat('b',64),
    upload_expires_at=now()-interval '1 minute' where id='33333333-1234-4333-8333-333333333333';
set role anon;
select pg_temp.assert_true(not exists(select from public.mybrain_public_media('33333333-1234-4333-8333-333333333333')), 'saved video private');
set role authenticated;
select public.mybrain_publish('44444444-1234-4444-8444-444444444444',1,'publish');
set role anon;
select pg_temp.assert_true((select content_type='video/mp4' and object_key like 'originals/%.mp4' from public.mybrain_public_media('33333333-1234-4333-8333-333333333333')), 'nested video published');
set role authenticated;
select public.mybrain_publish('44444444-1234-4444-8444-444444444444',2,'hide');
select public.mybrain_save_draft('44444444-1234-4444-8444-444444444444',3,'Mismatch',
    '[{"type":"image","props":{"url":"/media/33333333-1234-4333-8333-333333333333"}}]');
select pg_temp.expect_error($q$select public.mybrain_publish('44444444-1234-4444-8444-444444444444',4,'publish')$q$, '23514');
select public.mybrain_save_draft('44444444-1234-4444-8444-444444444444',4,'Unrelated property',
    '[{"type":"paragraph","props":{"url":"/media/33333333-1234-4333-8333-333333333333"}}]');
select public.mybrain_publish('44444444-1234-4444-8444-444444444444',5,'publish');
set role anon;
select pg_temp.assert_true(not exists(select from public.mybrain_public_media('33333333-1234-4333-8333-333333333333')), 'withdrawn video private despite unrelated property');
reset role;
delete from public.mybrain_editors;
