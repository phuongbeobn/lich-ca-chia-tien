import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (!cronSecret || request.headers.get("x-cron-secret") !== cronSecret) return new Response("Unauthorized", { status: 401 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("FROM_EMAIL");
  if (!supabaseUrl || !serviceRoleKey || !resendKey || !fromEmail) return new Response("Email service is not configured", { status: 500 });

  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data: tasks, error } = await supabase.rpc("claim_due_task_reminders");
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let sent = 0;
  let failed = 0;
  for (const task of tasks ?? []) {
    const { data: userResult, error: userError } = await supabase.auth.admin.getUserById(task.user_id);
    const email = userResult?.user?.email;
    if (userError || !email) {
      failed++;
      await releaseReminder(supabase, task.id, task.user_id, "Account email was not found");
      continue;
    }

    const due = new Date(task.due_at).toLocaleString("vi-VN", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });
    const title = escapeHtml(task.title);
    const notes = task.notes ? escapeHtml(task.notes).replaceAll("\n", "<br>") : "";
    const html = '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#26352e;line-height:1.7"><div style="background:#eaf2ec;padding:24px;border-radius:14px"><p style="margin:0 0 8px;color:#527b61;font-size:12px;letter-spacing:1px">NHỊP SỐNG · NHẮC VIỆC</p><h1 style="font-size:22px;margin:0 0 14px">Đến giờ rồi nhé ✳</h1><p style="margin:0">Bạn đã hẹn làm việc này vào <strong>' + due + '</strong>:</p><div style="background:#fff;margin-top:18px;padding:18px;border-radius:10px"><strong>' + title + '</strong>' + (notes ? '<p style="margin:10px 0 0;color:#677167">' + notes + '</p>' : '') + '</div></div><p style="color:#8a9389;font-size:12px;margin-top:18px">Bạn nhận email này vì đã bật nhắc việc trên Nhịp Sống.</p></div>';
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: fromEmail, to: [email], subject: `Đến giờ: ${task.title}`, html }),
      });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        failed++;
        await releaseReminder(supabase, task.id, task.user_id, detail || `Resend returned ${response.status}`);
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
  return Response.json({ checked: tasks?.length ?? 0, sent, failed });
});

async function releaseReminder(supabase: ReturnType<typeof createClient>, id: string, userId: string, reason: string) {
  await supabase.from("task_reminders").update({ reminder_claimed_at: null, reminder_error: reason }).eq("id", id).eq("user_id", userId);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
