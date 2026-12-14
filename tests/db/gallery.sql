reset role;
insert into public.mybrain_editors values ('11111111-1111-4111-8111-111111111111');
select pg_temp.assert_true(not has_function_privilege('anon','public.mybrain_edit_gallery()','execute'), 'private gallery draft');
select pg_temp.assert_true(not has_function_privilege('authenticated',
    'public.mybrain_prepare_gallery_asset(uuid,text,integer,integer,double precision,text)','execute'), 'cannot attest duration');
select pg_temp.assert_true(public.mybrain_public_gallery()->'items'='null','defaults to bundled collection');
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.expect_error('select public.mybrain_edit_gallery()', '42501');
select pg_temp.expect_error($q$select public.mybrain_save_gallery(0,'[]',true)$q$, '42501');
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select public.mybrain_reserve_media('99999999-1234-4333-8333-333333333333',100,'image/gif');
reset role;
update public.mybrain_media set state='ready',sha256=repeat('a',64),ownership_verified=true,storage_scope=repeat('b',64),
    upload_expires_at=now()-interval '1 minute' where id='99999999-1234-4333-8333-333333333333';
set role service_role;
select pg_temp.expect_error($q$select public.mybrain_prepare_gallery_asset('33333333-1234-4333-8333-333333333333',
    repeat('a',64),100,100,30.01,'poster')$q$,'23514');
select public.mybrain_prepare_gallery_asset('99999999-1234-4333-8333-333333333333',repeat('a',64),100,100,null,'poster');
set role authenticated;
select public.mybrain_save_gallery(0,'[{"id":"99999999-1234-4333-8333-333333333333","description":"Moving","frontpage":false}]',false);
select pg_temp.assert_true(public.mybrain_edit_gallery()->>'unpublished'='true','private draft');
select pg_temp.expect_error($q$select public.mybrain_save_gallery(0,'[]',true)$q$, '40001');
select pg_temp.expect_error($q$select public.mybrain_save_gallery(1,'[{"id":"33333333-1234-4333-8333-333333333333","description":"Unverified","frontpage":true}]',true)$q$, '23514');
select pg_temp.expect_error($q$select public.mybrain_claim_media_delete('99999999-1234-4333-8333-333333333333',
    (select revision from public.mybrain_media where id='99999999-1234-4333-8333-333333333333'),gen_random_uuid())$q$,'40001');
set role anon;
select pg_temp.assert_true(public.mybrain_gallery_poster('99999999-1234-4333-8333-333333333333') is null and
    not exists(select from public.mybrain_public_media('99999999-1234-4333-8333-333333333333')), 'draft original and poster private');
set role authenticated;
select public.mybrain_save_gallery(1,public.mybrain_edit_gallery()->'draft',true);
select public.mybrain_save_gallery(2,'[]',false);
set role anon;
select pg_temp.assert_true(public.mybrain_gallery_poster('99999999-1234-4333-8333-333333333333')='poster' and
    exists(select from public.mybrain_public_media('99999999-1234-4333-8333-333333333333')) and
    public.mybrain_public_gallery()#>>'{items,0,frontpage}'='false','published gallery survives later draft');
set role authenticated;
select public.mybrain_save_gallery(3,'[]',true);
reset role;
select pg_temp.assert_true(public.mybrain_public_gallery()->'items'='[]' and
    not exists(select from public.mybrain_public_media('99999999-1234-4333-8333-333333333333')) and
    (select ever_public from public.mybrain_media where id='99999999-1234-4333-8333-333333333333'), 'empty selection revokes gallery access and preserves history');
delete from public.mybrain_editors;
