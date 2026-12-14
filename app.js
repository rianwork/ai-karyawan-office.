let currentEmployee = "Direktur AI";
const chatbody = document.querySelector("#chatbody");
document.querySelectorAll(".employee").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll(".employee").forEach(x => x.classList.remove("selected"));
  btn.classList.add("selected"); currentEmployee = btn.dataset.employee;
  document.querySelector("#who").textContent = currentEmployee;
  addBubble(currentEmployee, "Saya siap menerima instruksi Anda.", "ai");
}));
function addBubble(name, text, type) {
  const div = document.createElement("div"); div.className = `bubble ${type}`;
  const b = document.createElement("b"); b.textContent = name;
  const p = document.createElement("p"); p.textContent = text;
  div.append(b,p); chatbody.append(div); chatbody.scrollTop = chatbody.scrollHeight; return p;
}
document.querySelector("#chatForm").addEventListener("submit", async e => {
  e.preventDefault();
  const input = document.querySelector("#message"), message = input.value.trim();
  if (!message) return;
  addBubble("Owner", message, "user"); input.value = "";
  const reply = addBubble(currentEmployee, "Sedang memproses instruksi…", "ai");
  const send = document.querySelector("#send"); send.disabled = true; send.textContent = "…";
  try {
    const me = await fetch("/api/auth/me");
    if (!me.ok) throw new Error("Sesi belum login. Silakan integrasikan layar login/bootstrap terlebih dahulu.");
    const list = await fetch("/api/employees");
    const employees = (await list.json()).employees || [];
    const selected = employees.find(x => x.name === currentEmployee);
    if (!selected) throw new Error("Profil karyawan tidak ditemukan.");
    const r = await fetch("/api/orchestrations", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,agentIds:[selected.id]})});
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Permintaan gagal.");
    reply.textContent = data.results?.[0]?.output || "Tidak ada hasil dari agent.";
  } catch(err) { reply.textContent = "Belum terhubung: " + err.message; reply.classList.add("error"); }
  finally { send.disabled = false; send.textContent = "Kirim ↑"; chatbody.scrollTop = chatbody.scrollHeight; }
});
