import hashlib, json, os, statistics, subprocess, time, uuid
from datetime import datetime, timezone
from pathlib import Path
import httpx
import chess
from app.prompts.coach_prompts import build_coach_system_prompt
from app.services.ai.coach_checker import check_coach_response

ROOT=Path(__file__).resolve().parent
DATA=ROOT/'holdout-positions.json'; OUT=ROOT/'holdout-results.json'
EVENTS=ROOT/'tools/benchmark-monitor/events.jsonl'
MODELS=('qwen3:8b','qwen3.5:9b'); TEMP=0.15; NUM_CTX=4096
RUN_ID='holdout-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
AGENT={'agent':'Codex','agent_session_id':RUN_ID,'run_id':RUN_ID,'git_branch':'codex/phase4-holdout-audit','working_dir':str(ROOT),'script_name':'run-holdout.py','pid':os.getpid()}

def emit(event,stage,**kw):
 if 'from_' in kw:kw['from']=kw.pop('from_')
 EVENTS.parent.mkdir(parents=True,exist_ok=True)
 rec={'v':2,'event_id':str(uuid.uuid4()),'ts':datetime.now(timezone.utc).isoformat(),'run_id':RUN_ID,'benchmark':'Independent ChessLens Phase 4 Holdout','benchmark_type':'paired_model_evaluation','stage':stage,'event':event,'attribution':AGENT,**kw}
 with EVENTS.open('a',encoding='utf8') as f:f.write(json.dumps(rec)+'\n')

def san_line(fen,uci):
 b=chess.Board(fen); out=[]
 for token in uci:
  try:m=chess.Move.from_uci(token); out.append(b.san(m)); b.push(m)
  except (ValueError,AssertionError):break
 return out

def context(c):
 e=c['engine']; before=e['before']; after=e['after']; top=before[0]; best=san_line(c['fenBefore'],top['pvUci']); played=c['playedMove']['san']
 def numbered(fen, moves):
  b=chess.Board(fen); parts=[]
  for token in moves:
   parts.append((f'{b.fullmove_number}.' if b.turn else f'{b.fullmove_number}...')+' '+token)
   m=next((m for m in b.legal_moves if b.san(m)==token),None)
   if m is None:break
   b.push(m)
  return ' '.join(parts)
 pvs=[]
 for x in before:
  ss=san_line(c['fenBefore'],x['pvUci']); pvs.append({'pvNumbered':numbered(c['fenBefore'],ss),'scoreText':f"{x['scoreCp']} cp from side-to-move; mate={x['scoreMate']}"})
 after_top=after[0]
 return {'playerMoveSan':played,'playedMoveSummary':f"{played} (from frozen game context)",'bestMoveSan':best[0] if best else '', 'bestLineNumbered':numbered(c['fenBefore'],best), 'principalVariations':pvs,'fenBefore':c['fenBefore'],'fenAfter':c['fenAfter'],'evalBeforeText':f"Stockfish depth 18 score {top['scoreCp']} cp from side-to-move",'evalAfterText':f"Stockfish depth 18 score {after_top['scoreCp']} cp from side-to-move",'tacticalPatterns':[]}

def hw():
 try:return subprocess.check_output(['nvidia-smi','--query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu','--format=csv,noheader,nounits'],text=True,timeout=4).strip()
 except Exception as e:return 'unavailable: '+str(e)

def inference(client,model,case,ctx,rep):
 system=build_coach_system_prompt('intermediate','explain_move')
 payload={'mode':'explain_move','user_message':'Explain the played move using the supplied engine context. Distinguish engine facts from your own explanation.','move_context':ctx}
 body={'model':model,'stream':True,'think':False,'keep_alive':'10m','options':{'temperature':TEMP,'num_ctx':NUM_CTX},'messages':[{'role':'system','content':system},{'role':'user','content':json.dumps(payload)}]}
 started=time.perf_counter(); first=None; chunks=[]; meta={}
 with client.stream('POST',os.getenv('OLLAMA_BASE_URL','http://127.0.0.1:11434').rstrip('/')+'/api/chat',json=body,timeout=180) as res:
  res.raise_for_status()
  for line in res.iter_lines():
   if not line:continue
   x=json.loads(line); msg=x.get('message') or {}; content=msg.get('content') or ''
   if content and first is None:first=time.perf_counter()-started
   chunks.append(content)
   if x.get('done'):meta=x
 text=''.join(chunks).strip(); elapsed=time.perf_counter()-started
 errs=check_coach_response({'fenBefore':case['fenBefore'],'fenAfter':case['fenAfter']},ctx,text)
 return {'case_id':case['id'],'category':case['category'],'repeat':rep,'model':model,'think':False,'text':text,'empty_response':not bool(text),'errors':errs,'total_s':round(elapsed,4),'ttft_s':round(first if first is not None else elapsed,4),'prompt_eval_count':meta.get('prompt_eval_count'),'eval_count':meta.get('eval_count'),'prompt_eval_duration_ns':meta.get('prompt_eval_duration'),'eval_duration_ns':meta.get('eval_duration'),'done_reason':meta.get('done_reason'),'hardware_after':hw(),'temperature':TEMP,'num_ctx':NUM_CTX}

def main():
 digest=hashlib.sha256(DATA.read_bytes()).hexdigest(); assert digest=='99082d8eada427af129f8fcb24d82da089e255d6a63d424b65559f5cc3e6df5e',digest
 ds=json.loads(DATA.read_text(encoding='utf8'))['positions']; assert len(ds)==30
 results={'run_id':RUN_ID,'agent':'Codex','dataset_sha256':digest,'generation':{'temperature':TEMP,'num_ctx':NUM_CTX,'think':False,'stream':True,'repetitions':3},'hardware_baseline':hw(),'runs':[]}
 emit('run_start','holdout',component='orchestrator',status='active',config=results['generation'],counts={'total':180,'completed':0,'pending':180,'passed':0,'failed':0,'skipped':0})
 with httpx.Client() as client:
  for rep in range(1,4):
   for i,c in enumerate(ds):
    ctx=context(c)
    emit('context_ready','holdout',component='contexts',status='active',from_='orchestrator',to='contexts',case_id=c['id'],case_label=f"holdout-{c['id']}",repeat=rep,position={'id':c['id'],'label':f"holdout-{c['id']}"})
    for model in (MODELS if (i+rep)%2 else MODELS[::-1]):
     emit('inference_start','holdout',component='ollama',status='processing',from_='contexts',to='ollama',model=model,case_id=c['id'],case_label=f"holdout-{c['id']}",repeat=rep,position={'id':c['id'],'label':f"holdout-{c['id']}"},counts={'total':180,'completed':len(results['runs']),'pending':180-len(results['runs']),'passed':0,'failed':0,'skipped':0})
     r=inference(client,model,c,ctx,rep); results['runs'].append(r)
     OUT.write_text(json.dumps(results,indent=2),encoding='utf8')
     emit('inference_complete','holdout',component='validator',status='active',from_='ollama',to='validator',model=model,case_id=c['id'],case_label=f"holdout-{c['id']}",repeat=rep,outcome='failed' if r['errors'] or r['empty_response'] else 'passed',position={'id':c['id']},metrics={'latency_s':r['total_s'],'ttft_s':r['ttft_s'],'eval_count':r['eval_count'],'tokens_per_second':(r['eval_count']/(r['eval_duration_ns']/1e9)) if r.get('eval_count') and r.get('eval_duration_ns') else None},counts={'total':180,'completed':len(results['runs']),'pending':180-len(results['runs']),'passed':sum(not x['errors'] and not x['empty_response'] for x in results['runs']),'failed':sum(bool(x['errors']) or x['empty_response'] for x in results['runs']),'skipped':0})
 results['finished_at']=datetime.now(timezone.utc).isoformat(); OUT.write_text(json.dumps(results,indent=2),encoding='utf8')
 emit('run_complete','complete',component='orchestrator',status='idle',counts={'total':180,'completed':180,'pending':0,'passed':sum(not x['errors'] and not x['empty_response'] for x in results['runs']),'failed':sum(bool(x['errors']) or x['empty_response'] for x in results['runs']),'skipped':0})
 print(f"Saved {len(results['runs'])} runs; dataset {digest}")
if __name__=='__main__':main()
