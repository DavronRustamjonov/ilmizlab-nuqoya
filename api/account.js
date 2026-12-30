import {get,put,list,del} from '@vercel/blob'
import {OAuth2Client} from 'google-auth-library'
import {randomBytes,createHash} from 'node:crypto'
const client=new OAuth2Client()
const random=()=>randomBytes(32).toString('hex')
const hash=x=>createHash('sha256').update(x).digest('hex')
const cid=process.env.GOOGLE_CLIENT_ID, admin=process.env.ADMIN_EMAIL?.trim().toLowerCase()
const write=(path,data)=>put(path,JSON.stringify(data),{access:'private',allowOverwrite:true,addRandomSuffix:false,contentType:'application/json'})
async function read(path){
 const v=await get(path,{access:'private',useCache:false})
 return v?new Response(v.stream).json():null
}
async function files(prefix){
 let out=[],cursor
 do{const r=await list({prefix,cursor,limit:1000});out.push(...r.blobs);cursor=r.hasMore?r.cursor:undefined}while(cursor)
 return out
}
const counts=[54,95,32,15,38,22,9,45,16,10,31,33,8,8,10,15,8,7,8,13,8,7,9,11,8,10,8,7,12,6,7,7,5,9,5,9,12,7,15,7,9,7,18,6,24,5,5,7,13,7]
function grade({i,answers}){
 if(!Number.isInteger(i)||i< -1||i>=counts.length||!Array.isArray(answers)||answers.length!==(i<0?50:counts[i]))return null
 const seen=new Set()
 let n=0
 for(const row of answers){
  if(!Array.isArray(row)||row.length!==3||!row.every(Number.isInteger))return null
  const [b,q,a]=row
  if(b<0||b>=50||i>=0&&b!==i||q<0||q>=counts[b]||a<0||a>4)return null
  seen.add(i<0?b:q)
  if(a===1)n++
 }
 return seen.size===answers.length?{i,n,total:answers.length}:null
}
async function history(id=''){
 const items=await files('results/'+(id?id+'/':''))
 return items.map(x=>{
  const [,uid,record]=x.pathname.split('/'),[time,i,n,total]=record.split('_')
  return {uid,time:+time,i:+i,n:+n,total:+total}
 }).sort((a,b)=>b.time-a.time)
}
function ranks(rows){
 const users=new Map()
 for(const {uid,i,n,total} of rows){
  if(i<0)continue
  const best=users.get(uid)||{}
  best[i]=Math.max(best[i]||0,Math.round(n*100/total));users.set(uid,best)
 }
 return [...users].map(([uid,b])=>({alias:uid.slice(0,8),points:Object.values(b).reduce((a,v)=>a+v,0),chapters:Object.keys(b).length,mastered:Object.values(b).filter(n=>n>=80).length})).sort((a,b)=>b.points-a.points||b.mastered-a.mastered||a.alias.localeCompare(b.alias))
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 const fail=status=>res.status(status).json({error:status})
 const cookie=(name,value,age)=>'__Host-'+name+'='+value+'; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age='+age
 const token=name=>(req.headers.cookie||'').split(/; */).find(x=>x.startsWith('__Host-'+name+'='))?.split('=')[1]
 const action=req.query.action||'me',post=req.method==='POST'
 if((['login','logout','score','challenge'].includes(action)?'POST':'GET')!==req.method)return fail(405)
 if(post&&(req.headers.origin!=='https://ilmizlab-nuqoya.vercel.app'||req.headers['content-type']!=='application/json'))return fail(403)
 try{
  if(action==='ranking')return res.json({rows:ranks(await history())})
  if(action==='challenge'){
   if(!cid)return fail(503)
   const nonce=random()
   res.setHeader('Set-Cookie',cookie('nonce',nonce,600))
   return res.json({nonce,clientId:cid})
  }
  const sid=token('sid'),path=sid&&/^[0-9a-f]{64}$/.test(sid)?'sessions/'+hash(sid):null
  if(action==='logout'){
   if(path)await del(path)
   res.setHeader('Set-Cookie',cookie('sid','',0));return res.json({ok:true})
  }
  if(action==='login'){
   if(!cid||!token('nonce')||typeof req.body?.credential!=='string')return fail(401)
   let p
   try{p=(await client.verifyIdToken({idToken:req.body.credential,audience:cid})).getPayload()}catch{return fail(401)}
   if(!p?.sub||!p.email||p.email_verified!==true||p.nonce!==token('nonce')||Date.now()/1000-p.iat>600)return fail(401)
   const uid=hash('nuqoya/'+p.sub),email=p.email.toLowerCase()
   const account={uid,name:String(p.name||'O‘quvchi').slice(0,90),email,authority:email.endsWith('@gmail.com')||!!p.hd}
   await write('members/'+uid,account)
   const key=random()
   await write('sessions/'+hash(key),{...account,expires:Date.now()+604800000})
   if(path)await del(path)
   res.setHeader('Set-Cookie',[cookie('sid',key,604800),cookie('nonce','',0)])
   return res.json({ok:true})
  }
  const user=path?await read(path):null
  if(!user||user.expires<=Date.now())return action==='me'?res.json({enabled:!!cid,user:null}):fail(401)
  const owner=!!admin&&user.authority&&user.email===admin
  if(action==='me')return res.json({enabled:!!cid,user:{name:user.name,email:user.email,alias:user.uid.slice(0,8),admin:owner},scores:await history(user.uid)})
  if(action==='score'){
   if(req.body?.alias!==user.uid.slice(0,8))return fail(403)
   const score=grade(req.body)
   if(!score)return fail(400)
   const {i,n,total}=score
   await write('results/'+user.uid+'/'+[Date.now(),i,n,total,random().slice(0,12)].join('_'),{})
   return res.json(score)
  }
  if(action==='admin'){
   if(!owner)return fail(403)
   const rows=await history(),members=await files('members/'),users=[]
   for(let j=0;j<members.length;j+=12){
    const group=await Promise.all(members.slice(j,j+12).map(x=>read(x.pathname)))
    for(const m of group)if(m)users.push({name:m.name,email:m.email,scores:rows.filter(x=>x.uid===m.uid)})
   }
   return res.json({users})
  }
  return fail(404)
 }catch(e){console.error('Account service',e.name);return fail(503)}
}
