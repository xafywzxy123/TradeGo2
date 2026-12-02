// Local-only worker acceptance. Finalization operates only on disposable test data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function verifyDurableCleanup({a,admin,other,anon,fixture,account,payload,ok,make,key,login,clients}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 // Prior fixture cycle has been archived. Use a fresh cycle.
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'fresh cleanup cycle');
 const cycleId=cycle.id??cycle[0].id;
 const tradeId=randomUUID(),unrelatedId=randomUUID(),data={...payload,cycle_id:cycleId};
 for(const id of [tradeId,unrelatedId])ok(await a.rpc('save_trade_with_strategies',{p_trade_id:id,p_expected_version:null,p_payload:data,p_strategy_ids:[]}),'fixture create');
 const strategy=ok(await a.from('strategies').insert({name:'Cleanup fixture strategy'}).select('id').single(),'strategy');
 const tags=ok(await a.from('mistake_tags').select('id').eq('is_active',true).limit(1),'tag');assert(tags.length);
 const before=ok(await a.from('trades').select('version').eq('id',tradeId).single(),'trade version');
 ok(await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:before.version,p_payload:{},p_strategy_ids:[strategy.id]}),'associate strategy');
 ok(await a.from('trade_mistake_tags').insert({trade_id:tradeId,tag_id:tags[0].id}),'associate tag');
 ok(await a.from('trade_stop_history').insert({trade_id:tradeId,moved_at:'2026-12-01T01:00:00Z',stop_price:2500}),'stop history');
 const legacyRevision=ok(await a.rpc('my_cycle_report_revision',{p_cycle_id:cycleId}),'legacy revision');assert.equal(legacyRevision,'report.pdf');
 const reportPath=fixture.id+'/'+cycleId+'/'+legacyRevision;
 const reportBytes=Buffer.from('%PDF-1.4\n% disposable fixture\n%%EOF');
 const reports=a.storage.from('trade-reports'),workerReports=admin.storage.from('trade-reports');
 ok(await reports.upload(reportPath,reportBytes,{contentType:'application/pdf',upsert:true}),'old cycle report');
 const path=()=>fixture.id+'/'+tradeId+'/entry/'+randomUUID()+'.png';
 const linked=path(),orphan=path(),late=path(),unrelated=fixture.id+'/'+unrelatedId+'/entry/'+randomUUID()+'.png';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 const bucket=a.storage.from('trade-images'),worker=admin.storage.from('trade-images');
 for(const p of [linked,orphan,unrelated])ok(await bucket.upload(p,png,{contentType:'image/png'}),'upload fixture');
 const signedPath=path();
 const signed=ok(await bucket.createSignedUploadUrl(signedPath),'pre-existing signed upload');
 const signedReport=ok(await reports.createSignedUploadUrl(reportPath,{upsert:true}),'pre-existing report upload');
 assert((await other.rpc('my_cycle_report_revision',{p_cycle_id:cycleId})).error,'foreign report revision exposed');
 assert((await anon.rpc('my_cycle_report_revision',{p_cycle_id:cycleId})).error,'anonymous report revision exposed');
 ok(await a.from('trade_images').insert({trade_id:tradeId,storage_path:linked,file_name:'fixture.png'}),'metadata');
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',tradeId),'recycle');
 const row=ok(await a.from('trades').select('version').eq('id',tradeId).single(),'version');
 const args={p_trade_id:tradeId,p_expected_version:row.version,p_confirm:'PERMANENT_DELETE'};
 assert((await a.rpc('lock_my_trade_cleanup',{...args,p_confirm:'NO'})).error);
 assert((await other.rpc('lock_my_trade_cleanup',args)).error);
 assert((await anon.rpc('lock_my_trade_cleanup',args)).error);
 assert((await a.rpc('lock_my_trade_cleanup',{...args,p_expected_version:row.version-1})).error);
 const second=make(key);clients.push(second);await login(second,fixture);
 const locked=await Promise.all([a.rpc('lock_my_trade_cleanup',args),second.rpc('lock_my_trade_cleanup',args)]);
 for(const result of locked)assert.equal(ok(result,'concurrent lock').state,'locked');
 assert.equal((await a.from('trades').update({deleted_at:null}).eq('id',tradeId)).error!=null,true,'restore accepted');
 assert((await second.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'archive accepted');
 assert((await second.storage.from('trade-images').upload(late,png,{contentType:'image/png'})).error,'late upload accepted');
 assert((await second.from('trade_images').insert({trade_id:unrelatedId,storage_path:orphan,file_name:'wrong.png'})).error,'cross-trade path accepted');
 assert((await second.from('trade_images').delete().eq('storage_path',linked)).error,'linked metadata deletion accepted');
 assert((await a.rpc('claim_trade_cleanup',{p_trade_id:tradeId})).error,'client worker claim');
 assert((await a.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})).error,'client finalization');
 assert((await anon.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})).error,'anonymous finalization');
 assert((await admin.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})).error,'premature finalization');
 assert((await a.rpc('my_cycle_report_revision',{p_cycle_id:cycleId})).error,'report revision exposed while cleanup pending');
 assert((await reports.download(reportPath)).error,'stale report readable');
 assert((await reports.upload(reportPath,reportBytes,{contentType:'application/pdf',upsert:true})).error,'stale report overwritten');
 assert((await second.storage.from('trade-images').copy(unrelated,late)).error,'copy to locked trade');
 assert((await second.storage.from('trade-images').move(unrelated,late)).error,'move to locked trade');
 assert((await second.storage.from('trade-images').createSignedUploadUrl(late)).error,'signed upload creation to locked trade');
 const claims=await Promise.all([admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId})]);
 const plans=claims.map(r=>ok(r,'parallel claim')).filter(Boolean);
 assert.equal(plans.length,1,'multiple worker leases');
 const first=plans[0];assert.deepEqual([...first.paths].sort(),[linked,orphan].sort());
 // Simulate interruption after only one file has been removed.
 ok(await worker.remove([linked]),'first object');
 assert.equal(ok(await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:first.lease_token,p_success:true}),'incomplete readback'),'retry');
 const retry=ok(await admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),'retry claim');
 assert.equal(retry.attempt,2);assert.deepEqual(retry.paths,[orphan]);
 assert((await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:first.lease_token,p_success:true})).error,'stale lease acknowledged');
 ok(await worker.remove(retry.paths),'retry remaining objects');
 assert.equal(ok(await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:retry.lease_token,p_success:true}),'verified readback'),'verified');
 assert.equal(ok(await admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),'no repeated verified claim'),null);
 assert((await bucket.download(linked)).error);assert((await bucket.download(orphan)).error);
 assert.deepEqual(Buffer.from(await ok(await bucket.download(unrelated),'unrelated preserved').arrayBuffer()),png);
 assert.equal(ok(await a.from('trades').select('id').eq('id',tradeId).single(),'locked trade retained').id,tradeId);
 assert((await a.from('trades').delete().eq('id',tradeId)).error,'final delete allowed');
 assert((await a.from('trades').update({deleted_at:null}).eq('id',tradeId)).error,'restore after image loss');
 assert((await a.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'archive after cleanup without finalization');
 // Already issued signed links may bypass subsequent RLS. Test the actual local stack,
 // and require normal read quarantine and finalizer absence checks if upload succeeds.
 const signedLate=await bucket.uploadToSignedUrl(signedPath,signed.token,png,{contentType:'image/png'});
 if(!signedLate.error){
   assert((await bucket.download(signedPath)).error,'late signed image readable');
   assert((await admin.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})).error,'late object finalization allowed');
   ok(await worker.remove([signedPath]),'remove signed late fixture');
 }
 assert((await admin.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})).error,'report still exists');
 for(const table of ['trade_images','trade_strategies','trade_mistake_tags','trade_stop_history']){
   assert.equal(ok(await a.from(table).select('trade_id').eq('trade_id',tradeId),'association before finalize').length,1,table+' prematurely removed');
 }
 ok(await workerReports.remove([reportPath]),'invalidate old cycle report');
 assert((await workerReports.download(reportPath)).error,'old report object remained');
 const final=await Promise.all([admin.rpc('finalize_trade_cleanup',{p_trade_id:tradeId}),admin.rpc('finalize_trade_cleanup',{p_trade_id:tradeId})]);
 for(const result of final)assert.equal(ok(result,'concurrent finalize'),'completed');
 assert.equal(ok(await admin.from('trades').select('id').eq('id',tradeId),'deleted trade readback').length,0);
 for(const table of ['trade_images','trade_strategies','trade_mistake_tags','trade_stop_history']){
   assert.equal(ok(await a.from(table).select('trade_id').eq('trade_id',tradeId),'cascade readback').length,0,table+' remained');
 }
 assert.equal(ok(await a.from('strategies').select('id').eq('id',strategy.id).single(),'strategy preserved').id,strategy.id);
 assert.equal(ok(await a.from('mistake_tags').select('id').eq('id',tags[0].id).single(),'tag preserved').id,tags[0].id);
 assert((await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:null,p_payload:data,p_strategy_ids:[]})).error,'offline resurrection accepted');
 assert((await bucket.upload(late,png,{contentType:'image/png'})).error,'late upload after completion');
 assert((await reports.upload(reportPath,reportBytes,{contentType:'application/pdf',upsert:true})).error,'old client regenerated stale report');
 const revision=ok(await a.rpc('my_cycle_report_revision',{p_cycle_id:cycleId}),'new report revision');
 assert.match(revision,/^report-[0-9a-f-]{36}\.pdf$/);
 assert.notEqual(revision,'report-'+tradeId+'.pdf','future report path must not derive from public trade ID');
 const newPath=fixture.id+'/'+cycleId+'/'+revision;
 ok(await reports.upload(newPath,reportBytes,{contentType:'application/pdf',upsert:true}),'regenerate current report');
 const replacement=Buffer.from('%PDF-1.4\n% replacement fixture\n%%EOF');
 ok(await reports.upload(newPath,replacement,{contentType:'application/pdf',upsert:true}),'same revision overwrite');
 assert.deepEqual(Buffer.from(await ok(await reports.download(newPath),'new report readback').arrayBuffer()),replacement);
 assert((await other.storage.from('trade-reports').download(newPath)).error,'other account current report');
 const lateImage=await bucket.uploadToSignedUrl(signedPath,signed.token,png,{contentType:'image/png'});
 const lateReport=await reports.uploadToSignedUrl(reportPath,signedReport.token,reportBytes,{contentType:'application/pdf'});
 assert((await bucket.download(signedPath)).error,'post-completion old image readable');
 assert((await reports.download(reportPath)).error,'post-completion stale report readable');
 assert((await a.rpc('completed_cleanup_residue',{p_trade_id:tradeId})).error,'client reconciliation access');
 const residue=ok(await admin.rpc('completed_cleanup_residue',{p_trade_id:tradeId}),'late residue inventory');
 if(!lateImage.error)assert(residue.image_paths.includes(signedPath),'late image not found');
 if(!lateReport.error)assert(residue.report_paths.includes(reportPath),'late report not found');
 assert(!residue.report_paths.includes(newPath),'current report incorrectly selected');
 if(residue.image_paths.length)ok(await worker.remove(residue.image_paths),'reconcile late images');
 if(residue.report_paths.length)ok(await workerReports.remove(residue.report_paths),'reconcile old report paths');
 const empty=ok(await admin.rpc('completed_cleanup_residue',{p_trade_id:tradeId}),'residue readback');
 assert.deepEqual(empty,{image_paths:[],report_paths:[]});
 assert.deepEqual(Buffer.from(await ok(await reports.download(newPath),'current report preserved').arrayBuffer()),replacement);
 console.log('PASS: deletion epoch report regeneration/overwrite, stale path quarantine and pre-issued signed upload residue reconciliation');
 assert.equal(ok(await admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),'completed no claim'),null);
 assert.equal(ok(await a.from('trades').select('id').eq('id',unrelatedId).single(),'other trade preserved').id,unrelatedId);
 ok(await worker.remove([unrelated]),'cleanup unrelated fixture');
 ok(await a.rpc('archive_trading_cycle',{p_cycle_id:cycleId}),'archive after finalized cleanup');
 console.log('PASS: concurrent final transaction, four dependent cascades, offline replay denial, report quarantine, unrelated data and archive');
 console.log('PASS: concurrent durable cleanup lock, restore/archive/upload/metadata protection, single lease, partial failure retry, stale lease rejection and verified screenshot cleanup');
}
