import { createHmac, timingSafeEqual } from "node:crypto";

const channelSecret = Deno.env.get("LINE_CHANNEL_SECRET") ?? "";
const channelAccessToken = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

async function reply(replyToken: string, text: string) {
  if (!channelAccessToken || !replyToken) return;
  const response = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${channelAccessToken}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: "text", text }],
    }),
  });
  if (!response.ok) {
    console.error("LINE reply failed:", response.status, await response.text());
  }
}

async function redeem(code: string, lineUserId: string): Promise<string> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/redeem_line_link_code`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify({ p_code: code, p_line_user_id: lineUserId }),
  });
  if (!response.ok) {
    console.error("LINE link RPC failed:", response.status, await response.text());
    return "error";
  }
  return await response.json();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const signature = req.headers.get("x-line-signature");
  const body = await req.text();
  if (!signature || !channelSecret) return new Response("Unauthorized", { status: 401 });

  const digest = createHmac("sha256", channelSecret).update(body).digest("base64");
  const a = new TextEncoder().encode(digest);
  const b = new TextEncoder().encode(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload: { events?: Array<Record<string, any>> };
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  for (const event of payload.events ?? []) {
    if (event.type !== "message" || event.message?.type !== "text") continue;
    const text = String(event.message.text ?? "").trim();
    const lineUserId = event.source?.userId;
    const replyToken = event.replyToken;
    if (!lineUserId) {
      await reply(replyToken, "กรุณาส่งข้อความแบบแชตส่วนตัวกับ KAPOOK เพื่อเชื่อมบัญชี");
      continue;
    }

    const match = text.match(/^KAP-[A-F0-9]{10}$/i);
    if (!match) {
      await reply(replyToken, "ยินดีต้อนรับสู่ KAPOOK 💗\nหากต้องการเชื่อมบัญชี ให้สร้างรหัสเชื่อมจากเว็บไซต์ KAPOOK แล้วส่งรหัสที่ขึ้นต้นด้วย KAP- มาที่นี่ (รหัสมีอายุ 10 นาที)");
      continue;
    }

    const result = await redeem(match[0], lineUserId);
    const messages: Record<string, string> = {
      linked: "เชื่อม LINE กับบัญชี KAPOOK สำเร็จแล้ว 💗",
      expired_or_invalid: "รหัสไม่ถูกต้องหรือหมดอายุแล้ว กรุณาสร้างรหัสใหม่จากเว็บไซต์ KAPOOK",
      line_already_linked: "LINE นี้เชื่อมกับบัญชี KAPOOK อื่นอยู่แล้ว",
      account_already_linked: "บัญชี KAPOOK นี้เชื่อม LINE ไว้แล้ว",
      error: "ระบบเชื่อมบัญชีขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
    };
    await reply(replyToken, messages[result] ?? messages.error);
  }

  console.log("LINE webhook received:", payload.events?.length ?? 0);
  return new Response("OK", { status: 200 });
});
