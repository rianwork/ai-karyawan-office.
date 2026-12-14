import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { generateWithAgent } from "./ai.js";
import { ROLES, hasRole, canManageWorkspace, canReviewApproval, validEmail, validPassword } from "./security.js";

const app = express();
const isProd = process.env.NODE_ENV === "production";
const jwtSecret = process.env.JWT_SECRET || "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET wajib minimal 32 karakter.");
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["'self'", "https://fonts.gstatic.com"], imgSrc: ["'self'", "data:"], connectSrc: ["'self'"],
  objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: isProd ? [] : null
}}}));
app.use(express.json({ limit: "256kb" }));
app.use(cookieParser());
app.use(express.static("public", { index: "index.html", maxAge: isProd ? "1h" : 0 }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false });
app.use("/api", apiLimiter);

function asyncRoute(fn) { return (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next); }
function issueToken(user) {
  return jwt.sign({ sub:user.id, org:user.organization_id, role:user.role, email:user.email }, jwtSecret, { expiresIn: process.env.JWT_EXPIRES_IN || "8h", issuer:"ai-karyawan-office", audience:"ai-karyawan-office-web" });
}
function setAuthCookie(res, token) {
  res.cookie("aio_session", token, { httpOnly:true, secure:process.env.COOKIE_SECURE === "true" || isProd, sameSite:"strict", path:"/", maxAge:8*60*60*1000 });
}
async function audit(req, eventType, entityType=null, entityId=null, metadata={}) {
  if (!req.user?.org) return;
  await pool.query(
    `INSERT INTO audit_logs(organization_id,actor_user_id,event_type,entity_type,entity_id,metadata,ip_address)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [req.user.org, req.user.id, eventType, entityType, entityId, JSON.stringify(metadata), req.ip]
  );
}
const requireAuth = asyncRoute(async (req,res,next) => {
  const token = req.cookies.aio_session;
  if (!token) return res.status(401).json({error:"Silakan login terlebih dahulu."});
  let claims;
  try { claims = jwt.verify(token, jwtSecret, {issuer:"ai-karyawan-office",audience:"ai-karyawan-office-web"}); }
  catch { res.clearCookie("aio_session",{path:"/"}); return res.status(401).json({error:"Sesi tidak valid atau kedaluwarsa."}); }
  const { rows } = await pool.query(
    "SELECT id,organization_id,full_name,email,role,is_active FROM users WHERE id=$1",
    [claims.sub]
  );
  const user = rows[0];
  if (!user || !user.is_active || user.organization_id !== claims.org || user.role !== claims.role) {
    res.clearCookie("aio_session",{path:"/"}); return res.status(401).json({error:"Akun tidak aktif atau sesi telah dicabut."});
  }
  req.user = { id:user.id, org:user.organization_id, name:user.full_name, email:user.email, role:user.role };
  next();
});
function allow(...roles) {
  return (req,res,next) => hasRole(req.user,roles) ? next() : res.status(403).json({error:"Anda tidak memiliki izin untuk tindakan ini."});
}
function sameOrigin(req,res,next) {
  const origin = req.get("origin");
  if (origin && process.env.APP_URL && origin !== process.env.APP_URL) return res.status(403).json({error:"Origin tidak diizinkan."});
  next();
}
app.use("/api", sameOrigin);

app.get("/api/health", asyncRoute(async (_req,res) => {
  await pool.query("SELECT 1");
  res.json({status:"ok",database:"connected",app:"AI Karyawan Office Enterprise"});
}));

app.post("/api/auth/bootstrap", authLimiter, asyncRoute(async (req,res) => {
  const { fullName, email, password, organizationName, bootstrapToken } = req.body || {};
  if (!process.env.BOOTSTRAP_TOKEN || bootstrapToken !== process.env.BOOTSTRAP_TOKEN) return res.status(403).json({error:"Token bootstrap salah atau belum dikonfigurasi."});
  if (!fullName || typeof fullName !== "string" || fullName.trim().length < 2 || fullName.length > 100 || !validEmail(email) || !validPassword(password) || !organizationName || organizationName.length > 120) {
    return res.status(400).json({error:"Nama, email valid, password minimal 12 karakter, dan nama organisasi wajib diisi."});
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const count = await client.query("SELECT COUNT(*)::int AS n FROM users");
    if (count.rows[0].n > 0) { await client.query("ROLLBACK"); return res.status(409).json({error:"Bootstrap sudah pernah digunakan. Owner pertama sudah terdaftar."}); }
    const org = (await client.query("INSERT INTO organizations(name) VALUES($1) RETURNING id,name",[organizationName.trim()])).rows[0];
    const hash = await bcrypt.hash(password,12);
    const user = (await client.query(
      "INSERT INTO users(organization_id,full_name,email,password_hash,role) VALUES($1,$2,lower($3),$4,'Owner') RETURNING id,organization_id,full_name,email,role",
      [org.id,fullName.trim(),email,hash])).rows[0];
    const agents = [
      ["Direktur AI","Direktur Strategi","Manajemen","Mengkoordinasikan pekerjaan dan menyusun strategi perusahaan.",["strategy","coordination"]],
      ["Marketing AI","Spesialis Pemasaran","Marketing","Menyusun strategi pemasaran, riset audiens, dan kampanye.",["marketing","research"]],
      ["Content Creator AI","Spesialis Konten","Konten","Membuat ide, kalender, naskah, dan caption konten.",["content","copywriting"]],
      ["Desainer AI","Spesialis Desain","Kreatif","Menyusun brief visual, konsep desain, dan arahan kreatif.",["design_brief"]],
      ["Admin AI","Administrator Operasional","Operasional","Membantu dokumentasi, SOP, dan administrasi.",["operations","documentation"]],
      ["Analis Data AI","Analis Data","Analitik","Menganalisis data yang diberikan pengguna dan menyusun insight.",["analytics","analysis"]]
    ];
    for (const a of agents) await client.query(
      "INSERT INTO employee_agents(organization_id,name,title,department,system_prompt,capabilities) VALUES($1,$2,$3,$4,$5,$6)",
      [org.id,a[0],a[1],a[2],a[3],JSON.stringify(a[4])]);
    await client.query("COMMIT");
    req.user = {id:user.id,org:org.id,name:user.full_name,email:user.email,role:user.role};
    await audit(req,"auth.bootstrap","user",user.id,{organization:org.name});
    setAuthCookie(res,issueToken(user));
    res.status(201).json({user:{id:user.id,name:user.full_name,email:user.email,role:user.role},organization:org});
  } catch(e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}));

app.post("/api/auth/login", authLimiter, asyncRoute(async (req,res) => {
  const {email,password} = req.body || {};
  if (!validEmail(email) || typeof password !== "string") return res.status(400).json({error:"Email atau password tidak valid."});
  const {rows} = await pool.query("SELECT id,organization_id,full_name,email,password_hash,role,is_active FROM users WHERE email=lower($1)",[email]);
  const user=rows[0];
  if (!user || !user.is_active || !(await bcrypt.compare(password,user.password_hash))) return res.status(401).json({error:"Email atau password salah."});
  req.user={id:user.id,org:user.organization_id,name:user.full_name,email:user.email,role:user.role};
  await audit(req,"auth.login","user",user.id);
  setAuthCookie(res,issueToken(user));
  res.json({user:{id:user.id,name:user.full_name,email:user.email,role:user.role}});
}));
app.post("/api/auth/logout", requireAuth, asyncRoute(async(req,res)=>{
  await audit(req,"auth.logout","user",req.user.id);
  res.clearCookie("aio_session",{httpOnly:true,secure:process.env.COOKIE_SECURE==="true"||isProd,sameSite:"strict",path:"/"});
  res.json({ok:true});
}));
app.get("/api/auth/me",requireAuth,(req,res)=>res.json({user:{id:req.user.id,name:req.user.name,email:req.user.email,role:req.user.role}}));

app.get("/api/users",requireAuth,allow(ROLES.OWNER,ROLES.MANAGER),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query("SELECT id,full_name,email,role,is_active,created_at FROM users WHERE organization_id=$1 ORDER BY created_at",[req.user.org]);
  res.json({users:rows});
}));
app.post("/api/users",requireAuth,allow(ROLES.OWNER,ROLES.MANAGER),asyncRoute(async(req,res)=>{
  const {fullName,email,password,role}=req.body||{};
  const allowed = req.user.role===ROLES.OWNER ? [ROLES.MANAGER,ROLES.STAFF] : [ROLES.STAFF];
  if(typeof fullName!=="string"||fullName.trim().length<2||fullName.length>100||!validEmail(email)||!validPassword(password)||!allowed.includes(role))
    return res.status(400).json({error:"Data anggota tidak valid atau role tidak diizinkan."});
  const hash=await bcrypt.hash(password,12);
  try {
    const {rows}=await pool.query("INSERT INTO users(organization_id,full_name,email,password_hash,role) VALUES($1,$2,lower($3),$4,$5) RETURNING id,full_name,email,role,is_active,created_at",[req.user.org,fullName.trim(),email,hash,role]);
    await audit(req,"user.created","user",rows[0].id,{role});
    res.status(201).json({user:rows[0]});
  } catch(error) { if(error.code==="23505") return res.status(409).json({error:"Email sudah digunakan."}); throw error; }
}));

app.get("/api/employees",requireAuth,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query("SELECT id,name,title,department,capabilities,is_active FROM employee_agents WHERE organization_id=$1 ORDER BY created_at",[req.user.org]);
  res.json({employees:rows});
}));
app.post("/api/employees",requireAuth,allow(ROLES.OWNER,ROLES.MANAGER),asyncRoute(async(req,res)=>{
  const {name,title,department,systemPrompt,capabilities=[]}=req.body||{};
  if (![name,title,department,systemPrompt].every(x=>typeof x==="string"&&x.trim()) || name.length>80 || systemPrompt.length>5000 || !Array.isArray(capabilities)) return res.status(400).json({error:"Data karyawan AI tidak valid."});
  const {rows}=await pool.query(
    "INSERT INTO employee_agents(organization_id,name,title,department,system_prompt,capabilities) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,title,department,capabilities,is_active",
    [req.user.org,name.trim(),title.trim(),department.trim(),systemPrompt.trim(),JSON.stringify(capabilities.slice(0,30))]);
  await audit(req,"employee.created","employee",rows[0].id,{name});
  res.status(201).json({employee:rows[0]});
}));

app.get("/api/projects",requireAuth,asyncRoute(async(req,res)=>{
 const {rows}=await pool.query("SELECT * FROM projects WHERE organization_id=$1 ORDER BY created_at DESC",[req.user.org]); res.json({projects:rows});
}));
app.post("/api/projects",requireAuth,allow(ROLES.OWNER,ROLES.MANAGER),asyncRoute(async(req,res)=>{
 const {name,description=""}=req.body||{};
 if(typeof name!=="string"||name.trim().length<2||name.length>150||typeof description!=="string"||description.length>5000)return res.status(400).json({error:"Nama proyek/deskripsi tidak valid."});
 const {rows}=await pool.query("INSERT INTO projects(organization_id,name,description,created_by) VALUES($1,$2,$3,$4) RETURNING *",[req.user.org,name.trim(),description,req.user.id]);
 await audit(req,"project.created","project",rows[0].id,{name}); res.status(201).json({project:rows[0]});
}));
app.get("/api/tasks",requireAuth,asyncRoute(async(req,res)=>{
 const {rows}=await pool.query("SELECT t.*,p.name AS project_name,e.name AS agent_name FROM tasks t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN employee_agents e ON e.id=t.assigned_agent_id WHERE t.organization_id=$1 ORDER BY t.created_at DESC",[req.user.org]); res.json({tasks:rows});
}));
app.post("/api/tasks",requireAuth,asyncRoute(async(req,res)=>{
 const {title,description="",projectId=null,agentId=null,priority="normal",dueAt=null}=req.body||{};
 if(typeof title!=="string"||title.trim().length<2||title.length>200||typeof description!=="string"||description.length>5000||!["low","normal","high","urgent"].includes(priority))return res.status(400).json({error:"Data tugas tidak valid."});
 if(projectId){const p=await pool.query("SELECT id FROM projects WHERE id=$1 AND organization_id=$2",[projectId,req.user.org]);if(!p.rowCount)return res.status(400).json({error:"Proyek tidak ditemukan."});}
 if(agentId){const a=await pool.query("SELECT id FROM employee_agents WHERE id=$1 AND organization_id=$2",[agentId,req.user.org]);if(!a.rowCount)return res.status(400).json({error:"Karyawan AI tidak ditemukan."});}
 const {rows}=await pool.query("INSERT INTO tasks(organization_id,project_id,assigned_agent_id,title,description,priority,created_by,due_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",[req.user.org,projectId,agentId,title.trim(),description,priority,req.user.id,dueAt]);
 await audit(req,"task.created","task",rows[0].id,{title});res.status(201).json({task:rows[0]});
}));
app.patch("/api/tasks/:id",requireAuth,asyncRoute(async(req,res)=>{
 const {status}=req.body||{};
 if(!["todo","in_progress","blocked","done","cancelled"].includes(status))return res.status(400).json({error:"Status tugas tidak valid."});
 const {rows}=await pool.query("UPDATE tasks SET status=$1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 RETURNING *",[status,req.params.id,req.user.org]);
 if(!rows[0])return res.status(404).json({error:"Tugas tidak ditemukan."});
 await audit(req,"task.status_changed","task",rows[0].id,{status});res.json({task:rows[0]});
}));

app.post("/api/approvals",requireAuth,asyncRoute(async(req,res)=>{
 const {actionType,payload={}}=req.body||{};
 if(typeof actionType!=="string"||actionType.trim().length<2||actionType.length>100||!payload||typeof payload!=="object"||Array.isArray(payload))return res.status(400).json({error:"Permintaan persetujuan tidak valid."});
 const {rows}=await pool.query("INSERT INTO approvals(organization_id,requested_by,action_type,payload) VALUES($1,$2,$3,$4) RETURNING *",[req.user.org,req.user.id,actionType.trim(),JSON.stringify(payload)]);
 await audit(req,"approval.requested","approval",rows[0].id,{actionType});res.status(201).json({approval:rows[0]});
}));
app.get("/api/approvals",requireAuth,asyncRoute(async(req,res)=>{
 const {rows}=await pool.query("SELECT a.*,u.full_name AS requester_name FROM approvals a LEFT JOIN users u ON u.id=a.requested_by WHERE a.organization_id=$1 ORDER BY a.created_at DESC",[req.user.org]);res.json({approvals:rows});
}));
app.post("/api/approvals/:id/review",requireAuth,allow(ROLES.OWNER),asyncRoute(async(req,res)=>{
 const {decision,note=""}=req.body||{};
 if(!["approved","rejected"].includes(decision)||typeof note!=="string"||note.length>2000)return res.status(400).json({error:"Keputusan persetujuan tidak valid."});
 const {rows}=await pool.query("UPDATE approvals SET status=$1,reviewed_by=$2,review_note=$3,reviewed_at=NOW() WHERE id=$4 AND organization_id=$5 AND status='pending' RETURNING *",[decision,req.user.id,note,req.params.id,req.user.org]);
 if(!rows[0])return res.status(404).json({error:"Permintaan tidak ditemukan atau sudah ditinjau."});
 await audit(req,`approval.${decision}`,"approval",rows[0].id,{note});res.json({approval:rows[0]});
}));

app.post("/api/orchestrations",requireAuth,allow(ROLES.OWNER,ROLES.MANAGER),asyncRoute(async(req,res)=>{
 const {message,agentIds}=req.body||{};
 if(typeof message!=="string"||message.trim().length<3||message.length>12000||!Array.isArray(agentIds)||agentIds.length<1||agentIds.length>5)return res.status(400).json({error:"Pesan dan 1-5 agentIds wajib diisi."});
 const unique=[...new Set(agentIds)];
 const found=await pool.query("SELECT id,name,title,system_prompt FROM employee_agents WHERE organization_id=$1 AND is_active=true AND id=ANY($2::uuid[])",[req.user.org,unique]);
 if(found.rows.length!==unique.length)return res.status(400).json({error:"Satu atau lebih karyawan AI tidak ditemukan."});
 const runGroup=randomUUID(); let context=""; const results=[];
 for(const agent of found.rows){
   try{
     const output=await generateWithAgent({agent,message:message.trim(),priorContext:context});
     await pool.query("INSERT INTO agent_runs(organization_id,initiated_by,agent_id,run_group_id,input_text,output_text,model,status) VALUES($1,$2,$3,$4,$5,$6,$7,'completed')",
       [req.user.org,req.user.id,agent.id,runGroup,message.trim(),output,process.env.OPENROUTER_MODEL||"openrouter/free"]);
     context += `\n\n${agent.name}:\n${output}`;
     results.push({agentId:agent.id,agentName:agent.name,status:"completed",output});
   }catch(error){
     await pool.query("INSERT INTO agent_runs(organization_id,initiated_by,agent_id,run_group_id,input_text,output_text,model,status) VALUES($1,$2,$3,$4,$5,$6,$7,'failed')",
       [req.user.org,req.user.id,agent.id,runGroup,message.trim(),error.message.slice(0,1000),process.env.OPENROUTER_MODEL||"openrouter/free"]);
     results.push({agentId:agent.id,agentName:agent.name,status:"failed",error:error.message});
     break;
   }
 }
 await audit(req,"orchestration.completed","agent_run",runGroup,{agentCount:results.length,success:results.every(x=>x.status==="completed")});
 res.json({runGroup,results,notice:"Orkestrasi ini menghasilkan teks/saran saja. Tidak ada tindakan eksternal yang dieksekusi."});
}));

app.get("/api/audit-logs",requireAuth,allow(ROLES.OWNER),asyncRoute(async(req,res)=>{
 const {rows}=await pool.query("SELECT id,actor_user_id,event_type,entity_type,entity_id,metadata,ip_address,created_at FROM audit_logs WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 200",[req.user.org]);res.json({logs:rows});
}));

app.use((err,req,res,_next)=>{
 console.error("Request error:",err.message);
 res.status(500).json({error:"Terjadi kesalahan internal. Periksa log server."});
});
const port=Number(process.env.PORT||3000);
app.listen(port,()=>console.log(`AI Karyawan Office Enterprise berjalan pada port ${port}`));
