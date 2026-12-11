import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const endpoint = `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-task-reminders`;
const telegramApi = "https://api.telegram.org";

Deno.serve(async (request) => {
  const cors = {
    "Access-Control-Allow-Origin": request.headers.get("origin") ?? "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret, x-telegram-bot-api-secret-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405, cors);

  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const cronSecret = Deno.env.get("CRON_SECRET");
  const webhookSecret = cronSecret ? await deriveWebhookSecret(cronSecret) : "";
  const webhookCall = !!webhookSecret && request.headers.get("x-telegram-bot-api-secret-token") === webhookSecret;
  if (webhookCall) {
    if (!botToken) return respond({ error: "Telegram bot is not configured" }, 500, cors);
    const supabase = adminClient();
    try {
      await handleTelegramUpdate(await request.json(), botToken, supabase);
      return respond({ ok: true }, 200, cors);
    } catch (error) {
      console.error("Telegram webhook failed", error);
      return respond({ error: "Telegram update failed" }, 500, cors);
    }
  }

  let body: Record<string, unknown> = {};
  try { body = await request.json(); } catch { /* empty cron request */ }

  if (body.action === "create-link") {
    if (!botToken) return respond({ error: "Telegram bot is not configured" }, 500, cors);
    return createLink(request, adminClient(), botToken, cors);
  }
  if (!cronSecret || request.headers.get("x-cron-secret") !== cronSecret) return respond({ error: "Unauthorized" }, 401, cors);
  if (!botToken) return respond({ error: "TELEGRAM_BOT_TOKEN is not configured" }, 500, cors);

  const supabase = adminClient();
  try {
    await ensureWebhook(botToken, webhookSecret);
  } catch (error) {
    console.error("Could not configure Telegram webhook", error);
    return respond({ error: "Could not configure Telegram webhook" }, 502, cors);
  }

  const { data: tasks, error } = await supabase.rpc("claim_due_task_reminders");
  if (error) return respond({ error: error.message }, 500, cors);
  let sent = 0;
  let failed = 0;

  for (const task of tasks ?? []) {
    const due = new Date(task.due_at).toLocaleString("vi-VN", {
      dateStyle: "full", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh",
    });
    const message = [
      "✳ NHẮC VIỆC ĐÚNG LÚC",
      "",
      task.title,
      task.notes ? `\n${task.notes}` : "",
      "",
      `Thời gian: ${due}`,
    ].join("\n");
    try {
      const response = await telegramRequest(botToken, "sendMessage", {
        chat_id: task.chat_id,
        text: message,
        disable_web_page_preview: true,
      });
      if (!response.ok) {
        failed++;
        await releaseReminder(supabase, task.id, task.user_id, response.description || `Telegram API error ${response.error_code}`);
        continue;
      }
      const { error: updateError } = await supabase.from("task_reminders").update({
        reminder_sent_at: new Date().toISOString(),
        reminder_claimed_at: null,
        reminder_error: null,
      }).eq("id", task.id).eq("user_id", task.user_id);
      if (updateError) failed++; else sent++;
    } catch (error) {
      failed++;
      await releaseReminder(supabase, task.id, task.user_id, String(error).slice(0, 500));
    }
  }
  return respond({ checked: tasks?.length ?? 0, sent, failed }, 200, cors);
});

function respond(body: unknown, status: number, headers: Record<string, string>) {
  return Response.json(body, { status, headers });
}

function adminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) throw new Error("Supabase service role is not configured");
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

async function createLink(request: Request, supabase: ReturnType<typeof adminClient>, botToken: string, cors: Record<string, string>) {
  const authHeader = request.headers.get("authorization") ?? "";
  const userToken = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!userToken) return respond({ error: "Sign in to connect Telegram" }, 401, cors);
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!publicKey) return respond({ error: "Supabase public key is not configured" }, 500, cors);
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, publicKey, {
    global: { headers: { Authorization: `Bearer ${userToken}` } },
    auth: { persistSession: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser(userToken);
  if (authError || !user) return respond({ error: "Your session expired. Please sign in again." }, 401, cors);

  const me = await telegramRequest(botToken, "getMe", {});
  if (!me.ok || !me.result?.username) return respond({ error: "Telegram bot details are unavailable" }, 502, cors);
  const code = crypto.randomUUID();
  const { error } = await supabase.from("telegram_link_codes").insert({
    code,
    user_id: user.id,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  });
  if (error) return respond({ error: "Could not create Telegram link" }, 500, cors);
  return respond({ url: `https://t.me/${me.result.username}?start=${code}` }, 200, cors);
}

async function ensureWebhook(botToken: string, secret: string) {
  const info = await telegramRequest(botToken, "getWebhookInfo", {});
  if (!info.ok) throw new Error(info.description || "getWebhookInfo failed");
  if (info.result?.url === endpoint && info.result?.has_custom_certificate) return;
  if (info.result?.url === endpoint && !info.result?.last_error_date) return;
  const result = await telegramRequest(botToken, "setWebhook", {
    url: endpoint,
    secret_token: secret,
    allowed_updates: ["message"],
  });
  if (!result.ok) throw new Error(result.description || "setWebhook failed");
}

async function deriveWebhookSecret(cronSecret: string): Promise<string> {
  const bytes = new TextEncoder().encode(`telegram-webhook:${cronSecret}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function handleTelegramUpdate(update: any, botToken: string, supabase: ReturnType<typeof adminClient>) {
  const message = update?.message;
  const chatId = message?.chat?.id;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  if (!chatId || !text.startsWith("/start")) return;
  const code = text.split(/\s+/, 2)[1] ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(code)) {
    await telegramRequest(botToken, "sendMessage", {
      chat_id: chatId,
      text: "Để liên kết an toàn, hãy quay lại trang Nhắc Việc, bấm Kết nối Telegram rồi mở liên kết mới nhất.",
    });
    return;
  }
  const { data: link, error } = await supabase.from("telegram_link_codes")
    .select("code,user_id,expires_at,used_at")
    .eq("code", code)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !link) {
    await telegramRequest(botToken, "sendMessage", {
      chat_id: chatId,
      text: "Liên kết đã hết hạn hoặc đã được dùng. Hãy tạo liên kết mới trong trang Nhắc Việc.",
    });
    return;
  }
  const { error: saveError } = await supabase.from("telegram_connections").upsert({
    user_id: link.user_id,
    chat_id: String(chatId),
    telegram_username: message.from?.username ?? null,
    connected_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (saveError) {
    await telegramRequest(botToken, "sendMessage", {
      chat_id: chatId,
      text: "Không thể liên kết tài khoản Telegram này. Nếu bạn đã dùng tài khoản này cho một tài khoản khác, hãy ngắt kết nối cũ trước.",
    });
    return;
  }
  await supabase.from("telegram_link_codes").update({ used_at: new Date().toISOString() }).eq("code", code);
  await telegramRequest(botToken, "sendMessage", {
    chat_id: chatId,
    text: "✅ Đã kết nối Telegram với Nhắc Việc. Bạn sẽ nhận tin khi các lời nhắc đến hạn.",
  });
}

async function telegramRequest(token: string, method: string, body: Record<string, unknown>) {
  const response = await fetch(`${telegramApi}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) return { ok: false, error_code: response.status, description: String(result?.description ?? "Telegram request failed").slice(0, 500), result: null };
  return result;
}

async function releaseReminder(supabase: ReturnType<typeof adminClient>, id: string, userId: string, reason: string) {
  await supabase.from("task_reminders").update({ reminder_claimed_at: null, reminder_error: reason })
    .eq("id", id).eq("user_id", userId);
}
