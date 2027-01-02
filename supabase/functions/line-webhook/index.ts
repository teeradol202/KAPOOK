import { createHmac, timingSafeEqual } from "node:crypto";

const channelSecret = Deno.env.get("LINE_CHANNEL_SECRET") ?? "";
const channelAccessToken = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("KAPOOK_SERVICE_ROLE_KEY") ?? "";

const headers = {
  apikey: serviceRoleKey,
  Authorization: `Bearer ${serviceRoleKey}`,
  "Content-Type": "application/json",
};

async function db(path: string, init: RequestInit = {}) {
  if (!supabaseUrl || !serviceRoleKey) throw new Error("Supabase server credentials unavailable");
  return await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init, headers: { ...headers, ...(init.headers ?? {}) },
  });
}
async function data(res: Response) {
  const body = await res.text();
  if (!res.ok) throw new Error(`DB ${res.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}
async function reply(token: string, text: string) {
  if (!token || !channelAccessToken) return;
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${channelAccessToken}` },
    body: JSON.stringify({ replyToken: token, messages: [{ type: "text", text }] }),
  });
  if (!res.ok) console.error("LINE reply failed:", res.status, await res.text());
}
function todayBangkok() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const v = (t: string) => p.find(x => x.type === t)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")}`;
}
function parse(text: string) {
  const normalized = text.replace(/,/g, "");
  const m = normalized.match(/(\d+(?:\.\d{1,2})?)\s*(?:บาท|บ)?/);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!(amount > 0) || !Number.isFinite(amount)) return null;
  const type = /รายรับ|เงินเดือน|เงินเข้า|รายได้|โบนัส|รับเงิน|ขายได้/.test(text) ? "income" : "expense";
  const payerHint = /บีม/.test(text) ? "beam" : /ธี/.test(text) ? "thee" : null;
  const splitMode = type === "income" || /ส่วนตัว|ไม่หาร|คนเดียว/.test(text) ? "personal" : (/หารสอง|หารครึ่ง|หารเท่าๆกัน/.test(text) ? "equal" : "personal");
  const description = text
    .replace(/(\d+(?:\.\d{1,2})?)\s*(?:บาท|บ)?/, " ")
    .replace(/รายจ่าย|รายรับ|เงินเดือน|เงินเข้า|รายได้|โบนัส|รับเงิน|ขายได้|บีม|ธี|จ่าย|รับ|ส่วนตัว|ไม่หาร|คนเดียว|หารสอง|หารครึ่ง|หารเท่าๆกัน/g, " ")
    .replace(/\s+/g, " ").trim() || (type === "income" ? "รายรับ" : "รายจ่าย");
  return { amount, type, payerHint, splitMode, description };
}
function findCategory(text: string, categories: any[], type: string) {
  const synonyms: Record<string,string[]> = {
    "อาหาร": ["กินข้าว","ข้าว","กับข้าว","ร้านอาหาร","ขนม"],
    "เครื่องดื่ม": ["กาแฟ","ชา","น้ำ","ชานม"],
    "เดินทาง": ["แท็กซี่","วิน","bts","mrt","รถ","น้ำมัน"],
    "ช้อปปิ้ง": ["ซื้อของ","ช้อป","เสื้อ","รองเท้า"],
    "สุขภาพ": ["ยา","หมอ","โรงพยาบาล"],
    "ความบันเทิง": ["หนัง","เกม","คอนเสิร์ต"],
    "เงินเดือน": ["เงินเดือน"],
    "รายได้เสริม": ["ฟรีแลนซ์"],
    "โบนัส": ["โบนัส"],
  };
  const t = text.toLowerCase();
  return categories.find(c => c.type === type &&
    (t.includes(c.name.toLowerCase()) || (synonyms[c.name] ?? []).some(s => t.includes(s))))?.id ?? null;
}
async function handle(event: any) {
  const token = String(event.replyToken ?? "");
  const lineId = event.source?.userId;
  if (!lineId) { await reply(token, "กรุณาส่งข้อความในแชตส่วนตัวกับ KAPOOK นะครับ"); return; }
  const text = String(event.message?.text ?? "").trim();
  const compactText = text.replace(/\s+/g, "").replace(/บาท/g, "");
  const fixedAmountCommand = compactText.match(/^(ธี|บีม)(\d+(?:\.\d{1,2})?)$/);
  const connRows = await data(await db(`line_user_connections?select=user_id,household_id&line_user_id=eq.${encodeURIComponent(lineId)}&limit=1`));
  const conn = connRows?.[0];

  if (!conn) {
    const match = text.match(/^KAP-[A-F0-9]{10}$/i);
    if (match) {
      const result = await data(await db("rpc/redeem_line_link_code", {
        method: "POST", body: JSON.stringify({ p_code: match[0], p_line_user_id: lineId }),
      }));
      const messages: Record<string,string> = {
        linked: "เชื่อม LINE กับบัญชี KAPOOK สำเร็จแล้ว 💗",
        expired_or_invalid: "รหัสไม่ถูกต้องหรือหมดอายุ กรุณาสร้างรหัสใหม่จากเว็บไซต์",
        line_already_linked: "LINE นี้เชื่อมกับบัญชี KAPOOK อื่นอยู่แล้ว",
        account_already_linked: "บัญชี KAPOOK นี้เชื่อม LINE ไว้แล้ว",
      };
      await reply(token, messages[result] ?? "เชื่อมบัญชีไม่สำเร็จ กรุณาลองใหม่");
    } else await reply(token, "ยินดีต้อนรับสู่ KAPOOK 💗 กรุณาเชื่อมบัญชีจากเว็บไซต์ก่อน โดยส่งรหัส KAP-... มาที่นี่");
    return;
  }

  // Edit the current draft before confirmation.
  const isSplitCommand =
    /^(?:หาร2|หารสอง|หารครึ่ง|หารเท่าๆกัน|ส่วนตัว|ไม่หาร|ธีจ่าย|บีมจ่าย)$/.test(compactText) ||
    /^ธี\d+(?:\.\d{1,2})?%?$/.test(compactText) ||
    /^บีม\d+(?:\.\d{1,2})?%?$/.test(compactText) ||
    /^ธี\d+(?:\.\d{1,2})?%?บีม\d+(?:\.\d{1,2})?%?$/.test(compactText) ||
    Boolean(fixedAmountCommand);
  if (isSplitCommand) {
    const drafts = await data(await db(`line_pending_transactions?select=*&line_user_id=eq.${encodeURIComponent(lineId)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`));
    const draft = drafts?.[0];
    if (!draft) { await reply(token, "ไม่มีรายการที่รอแก้ไข หรือรายการหมดอายุแล้วครับ ส่งรายการใหม่ได้เลย"); return; }
    const members = await data(await db(`household_members?select=user_id,role&household_id=eq.${draft.household_id}`));
    const ownerId = members.find((x:any) => x.role === "owner")?.user_id;
    const memberId = members.find((x:any) => x.role === "member")?.user_id;
    let patch:any = {};
    let splitText = "";
    if (/^(?:หาร2|หารสอง|หารครึ่ง|หารเท่าๆกัน)$/.test(compactText)) {
      patch = { split_mode: "equal", thee_share: null, beam_share: null };
      splitText = "หาร 50:50";
    } else if (/^(ส่วนตัว|ไม่หาร)$/.test(compactText)) {
      patch = { split_mode: "personal", thee_share: null, beam_share: null };
      splitText = `ส่วนตัว 100% (${draft.paid_by === ownerId ? "ธี" : "บีม"})`;
    } else if (compactText === "ธีจ่าย") {
      patch = { paid_by: ownerId, split_mode: "personal", thee_share: null, beam_share: null };
      splitText = "ส่วนตัว 100% (ธี)";
    } else if (compactText === "บีมจ่าย") {
      patch = { paid_by: memberId, split_mode: "personal", thee_share: null, beam_share: null };
      splitText = "ส่วนตัว 100% (บีม)";
    } else {
      const pair = compactText.match(/^ธี(\d+(?:\.\d{1,2})?)(%?)บีม(\d+(?:\.\d{1,2})?)(%?)$/);
      const singleThee = compactText.match(/^ธี(\d+(?:\.\d{1,2})?)%$/);
      const singleBeam = compactText.match(/^บีม(\d+(?:\.\d{1,2})?)%$/);
      const isPercent = Boolean(singleThee || singleBeam || pair?.[2] || pair?.[4]);
      let theeValue = 0;
      let beamValue = 0;
      let percentLabel = "";
      if (fixedAmountCommand) {
        const fixed = Number(fixedAmountCommand[2]);
        const total = Number(draft.amount);
        if (fixed > total) { await reply(token, `ยอดของ ${fixedAmountCommand[1]} ต้องไม่เกินยอดรวม ${total.toLocaleString("th-TH")} บาทครับ`); return; }
        theeValue = fixedAmountCommand[1] === "ธี" ? fixed : Number((total - fixed).toFixed(2));
        beamValue = fixedAmountCommand[1] === "บีม" ? fixed : Number((total - fixed).toFixed(2));
      } else if (singleThee || singleBeam) {
        const percent = Number((singleThee ?? singleBeam)![1]);
        if (percent > 100) { await reply(token, "เปอร์เซ็นต์ต้องอยู่ระหว่าง 0–100% ครับ"); return; }
        const theePercent = singleThee ? percent : 100 - percent;
        const beamPercent = 100 - theePercent;
        const total = Number(draft.amount);
        theeValue = Number((Math.round(total * theePercent) / 100).toFixed(2));
        beamValue = Number((total - theeValue).toFixed(2));
        percentLabel = `ธี ${theePercent}% / บีม ${beamPercent}%`;
      } else if (pair) {
        const first = Number(pair[1]), second = Number(pair[3]);
        if (isPercent) {
          if (!pair[2] || !pair[4] || Math.abs(first + second - 100) > 0.001) {
            await reply(token, "เปอร์เซ็นต์ต้องรวมกันให้ได้ 100% เช่น ธี 70% บีม 30%"); return;
          }
          const total = Number(draft.amount);
          theeValue = Number((Math.round(total * first) / 100).toFixed(2));
          beamValue = Number((total - theeValue).toFixed(2));
          percentLabel = `ธี ${first}% / บีม ${second}%`;
        } else {
          if (Math.abs(first + second - Number(draft.amount)) > 0.001) {
            await reply(token, `ยอดแบ่งต้องรวมกันเท่ากับ ${Number(draft.amount).toLocaleString("th-TH")} บาท เช่น ธี 700 บีม 300`); return;
          }
          theeValue = first;
          beamValue = second;
        }
      } else {
        await reply(token, "รูปแบบไม่ถูกต้องครับ ใช้ ธี 70%, บีม 30% หรือ ธี 500 บาท"); return;
      }
      patch = { split_mode: "custom", thee_share: theeValue, beam_share: beamValue };
      splitText = `${percentLabel ? percentLabel + " — " : ""}ธี ${theeValue.toLocaleString("th-TH")} บาท / บีม ${beamValue.toLocaleString("th-TH")} บาท`;
    }
    await data(await db(`line_pending_transactions?id=eq.${draft.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(patch) }));
    const updated = { ...draft, ...patch };
    const payerName = updated.paid_by === ownerId ? "ธี" : "บีม";
    await reply(token, `แก้ไขรายการแล้ว 💗\nรายละเอียด: ${updated.description}\nยอดรวม: ${Number(updated.amount).toLocaleString("th-TH")} บาท\nผู้จ่ายเงินจริง: ${payerName} (${Number(updated.amount).toLocaleString("th-TH")} บาท)\nรับผิดชอบ: ${splitText}\n\nตอบ ยืนยัน เพื่อบันทึก หรือ ยกเลิก เพื่อทิ้งรายการ`);
    return;
  }

  if (/^(ยกเลิก|ยกเลิกรายการ|cancel)$/i.test(text)) {
    await data(await db(`line_pending_transactions?line_user_id=eq.${encodeURIComponent(lineId)}`, { method: "DELETE" }));
    await reply(token, "ยกเลิกรายการที่รอยืนยันแล้วครับ"); return;
  }

  if (/^(ยืนยัน|ตกลง|บันทึก|confirm)$/i.test(text)) {
    const drafts = await data(await db(`line_pending_transactions?select=*&line_user_id=eq.${encodeURIComponent(lineId)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`));
    const draft = drafts?.[0];
    if (!draft) { await reply(token, "ไม่มีรายการที่รอยืนยัน หรือรายการหมดอายุแล้วครับ ส่งรายการใหม่ได้เลย"); return; }
    const members = await data(await db(`household_members?select=user_id,role&household_id=eq.${draft.household_id}`));
    const ownerId = members.find((x:any) => x.role === "owner")?.user_id;
    const memberId = members.find((x:any) => x.role === "member")?.user_id;
    if (!ownerId || !memberId) throw new Error("Household member roles missing");
    const amount = Number(draft.amount);
    const isThee = draft.paid_by === ownerId;
    const half = Number((amount / 2).toFixed(2));
    const theeShare = draft.split_mode === "equal" ? half : draft.split_mode === "custom" ? Number(draft.thee_share) : (isThee ? amount : 0);
    const beamShare = draft.split_mode === "equal" ? Number((amount-half).toFixed(2)) : draft.split_mode === "custom" ? Number(draft.beam_share) : (isThee ? 0 : amount);
    if (!Number.isFinite(theeShare) || !Number.isFinite(beamShare) || theeShare < 0 || beamShare < 0 || Math.abs(theeShare + beamShare - amount) > 0.001) {
      await reply(token, "ยอดรับผิดชอบรวมกันไม่ตรงกับยอดรายการ กรุณาแก้ไขการแบ่งก่อนยืนยันครับ"); return;
    }
    const txn = {
      household_id: draft.household_id, category_id: draft.category_id,
      transaction_type: draft.transaction_type, description: draft.description,
      amount, transaction_date: draft.transaction_date, paid_by: draft.paid_by,
      split_mode: draft.split_mode,
      thee_share: theeShare,
      beam_share: beamShare,
      note: draft.note,
    };
    await data(await db("transactions", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(txn) }));
    await data(await db(`line_pending_transactions?id=eq.${draft.id}`, { method: "DELETE" }));
    await reply(token, `บันทึกสำเร็จแล้ว 💗\n${draft.transaction_type === "income" ? "รายรับ" : "รายจ่าย"}: ${draft.description}\nยอดรวม: ${amount.toLocaleString("th-TH")} บาท\nผู้จ่ายเงินจริง: ${isThee ? "ธี" : "บีม"} (${amount.toLocaleString("th-TH")} บาท)\nรับผิดชอบ: ธี ${theeShare.toLocaleString("th-TH")} บาท / บีม ${beamShare.toLocaleString("th-TH")} บาท`);
    return;
  }

  const parsed = parse(text);
  if (!parsed) {
    await reply(token, "พิมพ์รายการพร้อมจำนวนเงินได้เลย เช่น\n• กินข้าว 120 บาท\n• บีมจ่ายค่ากาแฟ 85 บาท\n• เงินเดือนเข้า 25000 บาท\n\nตอบ ยืนยัน เพื่อบันทึก หรือ ยกเลิก เพื่อทิ้งรายการ");
    return;
  }
  const members = await data(await db(`household_members?select=user_id,role&household_id=eq.${conn.household_id}`));
  const ownerId = members.find((x:any) => x.role === "owner")?.user_id;
  const memberId = members.find((x:any) => x.role === "member")?.user_id;
  if (!ownerId || !memberId) throw new Error("Household member roles missing");
  const paidBy = parsed.payerHint === "beam" ? memberId : parsed.payerHint === "thee" ? ownerId : conn.user_id;
  const cats = await data(await db(`categories?select=id,name,type&household_id=eq.${conn.household_id}&is_active=eq.true`));
  const categoryId = findCategory(text, cats, parsed.type);
  const draft = {
    household_id: conn.household_id, user_id: conn.user_id, line_user_id: lineId,
    transaction_type: parsed.type, description: parsed.description, amount: parsed.amount,
    transaction_date: todayBangkok(), paid_by: paidBy, split_mode: parsed.splitMode,
    category_id: categoryId, note: null,
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
  await data(await db("line_pending_transactions?on_conflict=line_user_id", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(draft),
  }));
  const payerName = paidBy === ownerId ? "ธี" : "บีม";
  const categoryName = cats.find((c:any) => c.id === categoryId)?.name ?? "ยังไม่ระบุ";
  await reply(token, `ตรวจสอบรายการก่อนบันทึก 💗\nประเภท: ${parsed.type === "income" ? "รายรับ" : "รายจ่าย"}\nรายละเอียด: ${parsed.description}\nยอดรวม: ${parsed.amount.toLocaleString("th-TH")} บาท\nหมวดหมู่: ${categoryName}\nผู้จ่ายเงินจริง: ${payerName} (${parsed.amount.toLocaleString("th-TH")} บาท)\nการแบ่งความรับผิดชอบ: ${parsed.splitMode === "equal" ? "ธี 50% / บีม 50%" : `ส่วนตัว 100% (${payerName})`}\nวันที่: ${draft.transaction_date}\n\nแก้ไขได้: “หารสอง”, “ธีจ่าย”, “บีมจ่าย”, “ส่วนตัว” หรือกำหนดสัดส่วน เช่น “ธี 70%”, “บีม 30%” หรือ “ธี 500 บาท”\nตอบ “ยืนยัน” เพื่อบันทึก หรือ “ยกเลิก” เพื่อทิ้งรายการ (หมดอายุใน 15 นาที)`);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  const signature = req.headers.get("x-line-signature");
  const body = await req.text();
  if (!signature || !channelSecret) return new Response("Unauthorized", { status: 401 });
  const digest = createHmac("sha256", channelSecret).update(body).digest("base64");
  const a = new TextEncoder().encode(digest), b = new TextEncoder().encode(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return new Response("Invalid signature", { status: 401 });
  let payload: { events?: Array<Record<string, any>> };
  try { payload = JSON.parse(body); } catch { return new Response("Bad Request", { status: 400 }); }
  for (const event of payload.events ?? []) {
    if (event.type !== "message" || event.message?.type !== "text") continue;
    try { await handle(event); }
    catch (error) {
      console.error("LINE handling failed:", error);
      await reply(String(event.replyToken ?? ""), "ระบบขัดข้องชั่วคราว กรุณาลองอีกครั้ง");
    }
  }
  console.log("LINE webhook received:", payload.events?.length ?? 0);
  return new Response("OK", { status: 200 });
});
