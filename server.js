const express = require('express');
const axios = require('axios');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json());

let users = {};

// --- APEX ADMIN WALLET ---
let adminWallet = { totalInTill: 0, myProfit: 0, holdingForUsers: 0 };
let stats = { depositFees: 0, withdrawFees: 0, tradeFees: 0, fromLosses: 0, totalPaidWins: 0 };

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "ApexAdmin2026";
const DEPOSIT_FEE = 0.05;
const WITHDRAW_FEE = 0.05;
const TRADE_FEE = 0.02;

const CONSUMER_KEY = process.env.CONSUMER_KEY || "PASTE";
const CONSUMER_SECRET = process.env.CONSUMER_SECRET || "PASTE";
const SHORTCODE = process.env.SHORTCODE || "174379";
const PASSKEY = process.env.PASSKEY || "PASTE";
const CALLBACK_URL = process.env.CALLBACK_URL || "https://apex-server.onrender.com/api/callback";

async function getToken(){
  const auth = Buffer.from(CONSUMER_KEY+":"+CONSUMER_SECRET).toString('base64');
  const res = await axios.get("https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials", { headers:{ Authorization:"Basic "+auth } });
  return res.data.access_token;
}

app.post('/api/join', (req,res)=>{
  const { phone } = req.body;
  if(!users[phone]){
    users[phone] = { balance:0, joinedAt: new Date().toISOString() };
    console.log("🔔 NEW USER JOINED:", phone, "Total:", Object.keys(users).length);
  }
  res.json({success:true});
});

app.post('/api/deposit', async (req,res)=>{
  try{
    const { phone, amount } = req.body;
    const token = await getToken();
    const timestamp = new Date().toISOString().replace(/[-:T.]/g,'').slice(0,14);
    const password = Buffer.from(SHORTCODE+PASSKEY+timestamp).toString('base64');
    const resp = await axios.post("https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest", {
      BusinessShortCode: SHORTCODE, Password: password, Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline", Amount: amount,
      PartyA: phone, PartyB: SHORTCODE, PhoneNumber: phone,
      CallBackURL: CALLBACK_URL, AccountReference: "APEX", TransactionDesc: "APEX Deposit"
    }, { headers:{ Authorization:"Bearer "+token } });
    const fee = Math.round(amount * DEPOSIT_FEE);
    res.json({ success:true, data: resp.data, fee, willTradeWith: amount - fee });
  }catch(e){ res.status(500).json({ success:false, error: e.response?.data || e.message }); }
});

app.post('/api/callback', (req,res)=>{
  try{
    const body = req.body.Body.stkCallback;
    if(body.ResultCode === 0){
      const amount = body.CallbackMetadata.Item.find(i=>i.Name==="Amount").Value;
      const phone = body.CallbackMetadata.Item.find(i=>i.Name==="PhoneNumber").Value.toString();
      const fee = Math.round(amount * DEPOSIT_FEE);
      const toUser = amount - fee;
      if(!users[phone]) users[phone]={balance:0, joinedAt:new Date().toISOString()};
      users[phone].balance += toUser;
      adminWallet.totalInTill += amount;
      adminWallet.holdingForUsers += toUser;
      adminWallet.myProfit += fee;
      stats.depositFees += fee;
    }
  }catch(e){ console.log(e.message); }
  res.json({ ResultCode:0, ResultDesc:"OK" });
});

app.post('/api/withdraw', (req,res)=>{
  const { phone, amount } = req.body;
  if(!users[phone] || users[phone].balance < amount) return res.json({success:false, message:"Low balance"});
  const fee = Math.round(amount * WITHDRAW_FEE);
  const toSend = amount - fee;
  users[phone].balance -= amount;
  adminWallet.holdingForUsers -= amount;
  adminWallet.totalInTill -= toSend;
  adminWallet.myProfit += fee;
  stats.withdrawFees += fee;
  res.json({ success:true, willReceive: toSend, fee });
});

app.post('/api/trades', (req,res)=>{
  const { phone, amount, result } = req.body;
  if(!users[phone]) users[phone]={balance:0, joinedAt:new Date().toISOString()};
  const tradeFee = Math.round(amount * TRADE_FEE);
  adminWallet.myProfit += tradeFee;
  stats.tradeFees += tradeFee;
  if(result < 0){
    const loss = Math.abs(result);
    adminWallet.myProfit += loss;
    adminWallet.holdingForUsers -= loss;
    stats.fromLosses += loss;
  }
  if(result > 0){
    stats.totalPaidWins += result;
    adminWallet.holdingForUsers += result;
  }
  users[phone].balance += result - tradeFee;
  if(users[phone].balance < 0) users[phone].balance = 0;
  res.json({ success:true, balance: users[phone].balance, tradeFee });
});

app.post('/api/secret-admin', (req,res)=>{
  if(req.body.password !== ADMIN_PASSWORD) return res.json({success:false, message:"Wrong"});
  res.json({ success:true, adminWallet, stats, totalUsers: Object.keys(users).length, users });
});

app.post('/api/secret-admin/withdraw', (req,res)=>{
  if(req.body.password !== ADMIN_PASSWORD) return res.json({success:false});
  const amount = adminWallet.myProfit;
  adminWallet.myProfit = 0;
  adminWallet.totalInTill -= amount;
  res.json({ success:true, amount, message:`Withdraw ${amount} KES profit to your personal number` });
});

// --- SECRET ADMIN PAGE - COMBINED INSIDE SAME FILE ---
app.get('/apex-admin-secret', (req,res)=>{
  res.send(`<!DOCTYPE html><html><head><title>Admin</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#0a0a0a;color:#fff;font-family:Arial;padding:15px}input,button{padding:12px;width:100%;margin:8px 0;border-radius:8px;box-sizing:border-box}button{background:#00ff88;color:#000;font-weight:bold;border:none}.card{background:#1a1a1a;padding:15px;border-radius:12px;margin:10px 0}.user{background:#222;padding:10px;border-radius:8px;margin:5px 0;display:flex;justify-content:space-between}</style></head><body>
<h2>🔒 APEX ADMIN ONLY</h2><input id="pw" type="password" placeholder="Admin Password"><button onclick="load()">View My Wallet</button><div id="out"></div>
<script>
async function load(){
  const r = await fetch('/api/secret-admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})});
  const d = await r.json();
  if(!d.success) return document.getElementById('out').innerHTML="Wrong password";
  let usersHtml = "";
  for(let phone in d.users){ usersHtml += '<div class="user"><span>📱 '+phone+'<br><small>'+(d.users[phone].joinedAt ? new Date(d.users[phone].joinedAt).toLocaleString() : "")+'</small></span><b>'+d.users[phone].balance+' KES</b></div>'; }
  document.getElementById('out').innerHTML = '<div class="card"><h1>💰 Total in Till: '+d.adminWallet.totalInTill+' KES</h1><p>🔒 Holding for Users: '+d.adminWallet.holdingForUsers+' KES</p><h2 style="color:#00ff88">✅ MY PROFIT: '+d.adminWallet.myProfit+' KES</h2><p>Deposit Fees: '+d.stats.depositFees+' | Withdraw Fees: '+d.stats.withdrawFees+'<br>Trade Fees: '+d.stats.tradeFees+' | From Losses: '+d.stats.fromLosses+'<br>Paid Out Wins: '+d.stats.totalPaidWins+'</p><button onclick="withdraw()">Withdraw My Profit</button></div><div class="card"><h3>👥 All Users ('+d.totalUsers+') - You can see all balances</h3>'+(usersHtml || "No users yet")+'</div>';
}
async function withdraw(){
  const r = await fetch('/api/secret-admin/withdraw',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})});
  const d = await r.json(); alert(d.message); load();
}
</script></body></html>`);
});

app.get('/', (req,res)=> res.send("APEX Server Running"));
const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log("Server on "+PORT));
