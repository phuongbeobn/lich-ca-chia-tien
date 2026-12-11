let reminderRows = [];
let reminderFilter = 'open';
let reminderEditingId = null;
let reminderChannel = null;
let reminderUserId = null;
let reminderLoading = false;
let telegramConnection = null;
let telegramPendingLink = false;

const reminderNode = id => document.getElementById(id);
const escapeReminderHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const vietnamWallClock = (date = new Date()) => new Date(date.getTime() + 7 * 3600000);
const vietnamDateInput = (date = new Date()) => { const v = vietnamWallClock(date); return `${v.getUTCFullYear()}-${String(v.getUTCMonth()+1).padStart(2,'0')}-${String(v.getUTCDate()).padStart(2,'0')}`; };
const toVietnamISO = (day, time) => { const [year,month,date] = day.split('-').map(Number); const [hour,minute] = time.split(':').map(Number); return new Date(Date.UTC(year,month-1,date,hour-7,minute)).toISOString(); };
const showReminderTime = value => new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value));

function setReminderMessage(message, isError = false) {
  const node = reminderNode('reminder-message');
  if (!node) return;
  node.textContent = message;
  node.classList.toggle('error', isError);
}

function renderReminderAccess(message = '') {
  const ready = !!(syncClient && currentUser);
  reminderNode('reminder-auth-gate').classList.toggle('is-hidden', ready);
  reminderNode('reminder-workspace').classList.toggle('is-hidden', !ready);
  const gate = reminderNode('reminder-auth-gate');
  if (!syncClient) {
    gate.querySelector('h3').textContent = 'Cần kết nối cơ sở dữ liệu';
    gate.querySelector('p').innerHTML = 'Hãy cấu hình Supabase và chạy phần SQL <strong>task reminders</strong> theo README để bật tính năng này.';
  } else if (!currentUser) {
    gate.querySelector('h3').textContent = 'Đăng nhập để đồng bộ lời nhắc';
    gate.querySelector('p').innerHTML = 'Lời nhắc được lưu riêng cho tài khoản của bạn. Mở tab <strong>Chia tiền chi tiêu</strong> để đăng nhập.';
  }
  if (ready && message) setReminderMessage(message, true);
}

async function loadReminderTasks(showError = true) {
  if (!syncClient || !currentUser) { reminderRows = []; renderReminderAccess(); renderReminderList(); return; }
  if (reminderLoading) return;
  reminderLoading = true;
  const { data, error } = await syncClient.from('task_reminders').select('id,user_id,title,notes,due_at,remind_telegram,completed_at,reminder_sent_at,reminder_error,created_at').eq('user_id', currentUser.id).order('due_at', { ascending: true });
  reminderLoading = false;
  if (error) {
    renderReminderAccess();
    if (showError) setReminderMessage(`Chưa tải được lời nhắc: ${error.message}. Hãy chạy supabase/task-reminders.sql.`, true);
    return;
  }
  reminderRows = data || [];
  renderReminderList();
}

function renderReminderList() {
  const list = reminderNode('reminder-list');
  if (!list) return;
  const rows = reminderRows.filter(task => reminderFilter === 'all' || (reminderFilter === 'done' ? !!task.completed_at : !task.completed_at));
  if (!rows.length) {
    list.innerHTML = `<div class="reminder-empty"><span>✳</span>${reminderFilter === 'done' ? 'Chưa có việc nào hoàn thành.' : reminderFilter === 'open' ? 'Danh sách đang trống. Thêm một việc nhé.' : 'Chưa có lời nhắc nào.'}</div>`;
    return;
  }
  const now = Date.now();
  list.innerHTML = [...rows].sort((a,b) => Number(!!a.completed_at)-Number(!!b.completed_at) || new Date(a.due_at)-new Date(b.due_at)).map(task => {
    const overdue = !task.completed_at && new Date(task.due_at).getTime() < now;
    const telegramStatus = task.remind_telegram ? (task.reminder_sent_at ? 'Telegram đã gửi' : telegramConnection ? 'Telegram sẽ gửi' : 'Chưa kết nối Telegram') : 'Không gửi Telegram';
    return `<article class="reminder-item ${task.completed_at?'completed':''}">
      <button class="reminder-done-button" type="button" data-reminder-done="${escapeReminderHTML(task.id)}" aria-label="${task.completed_at?'Đánh dấu chưa xong':'Hoàn thành'}">${task.completed_at?'✓':''}</button>
      <div class="reminder-item-main"><div class="reminder-item-title">${escapeReminderHTML(task.title)}</div>${task.notes?`<div class="reminder-item-notes">${escapeReminderHTML(task.notes)}</div>`:''}<div class="reminder-item-meta"><span class="${overdue?'reminder-overdue':''}">◷ ${showReminderTime(task.due_at)}${overdue?' · Quá hạn':''}</span><span>·</span><span class="reminder-channel-state">${telegramStatus}</span>${task.reminder_error?`<span class="reminder-overdue" title="${escapeReminderHTML(task.reminder_error)}">· Lỗi Telegram</span>`:''}</div></div>
      <div class="reminder-item-actions"><button type="button" data-reminder-edit="${escapeReminderHTML(task.id)}" aria-label="Sửa lời nhắc" title="Sửa">↗</button><button type="button" data-reminder-delete="${escapeReminderHTML(task.id)}" aria-label="Xóa lời nhắc" title="Xóa">×</button></div>
    </article>`;
  }).join('');
  list.querySelectorAll('[data-reminder-done]').forEach(button => button.onclick = () => toggleReminder(button.dataset.reminderDone));
  list.querySelectorAll('[data-reminder-edit]').forEach(button => button.onclick = () => editReminder(button.dataset.reminderEdit));
  list.querySelectorAll('[data-reminder-delete]').forEach(button => button.onclick = () => deleteReminder(button.dataset.reminderDelete));
}

async function toggleReminder(id) {
  const task = reminderRows.find(row => row.id === id);
  if (!task || !currentUser) return;
  const completed_at = task.completed_at ? null : new Date().toISOString();
  const { error } = await syncClient.from('task_reminders').update({ completed_at }).eq('id', id).eq('user_id', currentUser.id);
  if (error) { setReminderMessage(`Không cập nhật được: ${error.message}`, true); return; }
  await loadReminderTasks(false);
}

function editReminder(id) {
  const task = reminderRows.find(row => row.id === id);
  if (!task) return;
  reminderEditingId = id;
  const wallClock = vietnamWallClock(new Date(task.due_at));
  reminderNode('reminder-title').value = task.title;
  reminderNode('reminder-notes').value = task.notes || '';
  reminderNode('reminder-date').value = vietnamDateInput(new Date(task.due_at));
  reminderNode('reminder-time').value = `${String(wallClock.getUTCHours()).padStart(2,'0')}:${String(wallClock.getUTCMinutes()).padStart(2,'0')}`;
  reminderNode('reminder-telegram-enabled').checked = task.remind_telegram;
  reminderNode('reminder-form-title').textContent = 'Chỉnh một chút';
  reminderNode('save-reminder').innerHTML = 'Lưu thay đổi <span>→</span>';
  reminderNode('cancel-reminder-edit').classList.remove('is-hidden');
  reminderNode('reminder-title').focus();
  window.scrollTo({top: reminderNode('reminder-form').getBoundingClientRect().top + window.scrollY - 30, behavior:'smooth'});
}

function resetReminderForm() {
  reminderEditingId = null;
  reminderNode('reminder-form').reset();
  reminderNode('reminder-date').value = vietnamDateInput();
  reminderNode('reminder-time').value = '09:00';
  reminderNode('reminder-telegram-enabled').checked = true;
  reminderNode('reminder-form-title').textContent = 'Một việc cần nhớ';
  reminderNode('save-reminder').innerHTML = 'Lưu lời nhắc <span>→</span>';
  reminderNode('cancel-reminder-edit').classList.add('is-hidden');
  setReminderMessage('');
}

async function saveReminder(event) {
  event.preventDefault();
  if (!syncClient || !currentUser) { setReminderMessage('Đăng nhập trước khi lưu lời nhắc.', true); return; }
  const title = reminderNode('reminder-title').value.trim();
  const due_at = toVietnamISO(reminderNode('reminder-date').value, reminderNode('reminder-time').value);
  const remindTelegram = reminderNode('reminder-telegram-enabled').checked;
  if (!title || Number.isNaN(new Date(due_at).getTime())) { setReminderMessage('Nhập tên công việc, ngày và giờ hợp lệ.', true); return; }
  if (remindTelegram && !telegramConnection) { setReminderMessage('Hãy kết nối Telegram và bấm Start với bot trước khi bật gửi tin.', true); return; }
  const button = reminderNode('save-reminder');
  button.disabled = true;
  const payload = { title, notes: reminderNode('reminder-notes').value.trim() || null, due_at, remind_telegram: remindTelegram, reminder_sent_at: null, reminder_error: null };
  let result;
  if (reminderEditingId) result = await syncClient.from('task_reminders').update(payload).eq('id', reminderEditingId).eq('user_id', currentUser.id);
  else result = await syncClient.from('task_reminders').insert({ ...payload, user_id: currentUser.id });
  button.disabled = false;
  if (result.error) { setReminderMessage(`Chưa lưu được: ${result.error.message}. Hãy chạy supabase/task-reminders.sql.`, true); return; }
  resetReminderForm();
  setReminderMessage(remindTelegram ? 'Đã lưu. Telegram sẽ nhắn cho bạn khi đến giờ.' : 'Đã lưu lời nhắc.');
  await loadReminderTasks(false);
}

async function deleteReminder(id) {
  const task = reminderRows.find(row => row.id === id);
  if (!task || !currentUser || !confirm(`Xóa lời nhắc “${task.title}”?`)) return;
  const { error } = await syncClient.from('task_reminders').delete().eq('id', id).eq('user_id', currentUser.id);
  if (error) { setReminderMessage(`Không xóa được: ${error.message}`, true); return; }
  await loadReminderTasks(false);
}

function subscribeReminderChanges() {
  if (!syncClient || !currentUser || reminderUserId === currentUser.id) return;
  if (reminderChannel) syncClient.removeChannel(reminderChannel);
  reminderUserId = currentUser.id;
  reminderChannel = syncClient.channel(`task-reminders-${currentUser.id}`).on('postgres_changes',{event:'*',schema:'public',table:'task_reminders',filter:`user_id=eq.${currentUser.id}`},()=>loadReminderTasks(false)).subscribe();
}

window.refreshReminderTasks = async () => {
  renderReminderAccess();
  if (currentUser && syncClient) { subscribeReminderChanges(); await Promise.all([loadReminderTasks(false), refreshTelegramConnection()]); }
  else {
    if (reminderChannel && syncClient) syncClient.removeChannel(reminderChannel);
    reminderChannel = null; reminderUserId = null; reminderRows = []; renderReminderList();
  }
};

async function refreshTelegramConnection() {
  if (!syncClient || !currentUser) return;
  const { data, error } = await syncClient.from('telegram_connections').select('telegram_username,connected_at').eq('user_id', currentUser.id).maybeSingle();
  if (error) { setReminderMessage(`Chưa tải được trạng thái Telegram: ${error.message}. Hãy chạy supabase/task-reminders.sql.`, true); return; }
  telegramConnection = data || null;
  const state = reminderNode('telegram-connection-state');
  state.textContent = telegramConnection ? `Đã kết nối${telegramConnection.telegram_username ? ` · @${telegramConnection.telegram_username}` : ''}` : 'Chưa kết nối Telegram';
  if (telegramConnection) {
    telegramPendingLink = false;
    reminderNode('telegram-connection-help').textContent = 'Tài khoản Telegram này sẽ nhận các lời nhắc riêng của bạn.';
  } else if (!telegramPendingLink) reminderNode('telegram-connection-help').textContent = 'Bấm Kết nối, sau đó chọn Start trong Telegram để liên kết tài khoản.';
  reminderNode('connect-telegram').classList.toggle('is-hidden', !!telegramConnection);
  reminderNode('disconnect-telegram').classList.toggle('is-hidden', !telegramConnection);
  reminderNode('reminder-telegram-enabled').disabled = !telegramConnection;
  reminderNode('telegram-reminder-help').textContent = telegramConnection ? 'Bot sẽ gửi tin riêng vào Telegram khi đến giờ.' : 'Kết nối Telegram ở phía trên để bật gửi tin.';
  if (!telegramConnection) reminderNode('reminder-telegram-enabled').checked = false;
}

async function connectTelegram() {
  const button = reminderNode('connect-telegram');
  button.disabled = true;
  try {
    const { data, error } = await syncClient.functions.invoke('send-task-reminders', { body: { action: 'create-link' } });
    let detail = data?.error || error?.message || 'lỗi không xác định';
    if (error?.context && typeof error.context.clone === 'function') {
      const payload = await error.context.clone().json().catch(() => null);
      if (payload?.error) detail = payload.error;
    }
    if (error || !data?.url) {
      telegramPendingLink = false;
      const help = reminderNode('telegram-connection-help');
      if (/telegram bot is not configured/i.test(detail)) {
        help.textContent = 'Bot chưa được cấu hình. Cần thêm TELEGRAM_BOT_TOKEN trong Supabase → Edge Functions → Secrets.';
        setReminderMessage('Chưa kết nối được: thiếu TELEGRAM_BOT_TOKEN trong Supabase Secrets.', true);
      } else {
        setReminderMessage(`Chưa tạo được liên kết Telegram: ${detail}`, true);
      }
      return;
    }
    telegramPendingLink = true;
    const help = reminderNode('telegram-connection-help');
    help.replaceChildren(document.createTextNode('Mở Telegram và bấm Start để hoàn tất: '));
    const link = document.createElement('a');
    link.href = data.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Mở bot Telegram';
    help.append(link);
    setReminderMessage('Sau khi bấm Start, trang sẽ tự cập nhật trạng thái kết nối.');
    const started = Date.now();
    const poll = async () => {
      await refreshTelegramConnection();
      if (telegramConnection || Date.now() - started > 120000) return;
      window.setTimeout(poll, 3000);
    };
    window.setTimeout(poll, 3000);
  } catch (error) {
    telegramPendingLink = false;
    setReminderMessage(`Không gọi được dịch vụ Telegram: ${error?.message || 'hãy thử tải lại trang.'}`, true);
  } finally {
    button.disabled = false;
  }
}

async function disconnectTelegram() {
  if (!currentUser || !telegramConnection || !confirm('Ngắt kết nối Telegram? Lời nhắc đã lưu sẽ không gửi tin cho tới khi kết nối lại.')) return;
  const { error } = await syncClient.from('telegram_connections').delete().eq('user_id', currentUser.id);
  if (error) { setReminderMessage(`Không ngắt được Telegram: ${error.message}`, true); return; }
  telegramConnection = null;
  await refreshTelegramConnection();
  setReminderMessage('Đã ngắt kết nối Telegram.');
}

reminderNode('go-expenses-login').onclick = () => document.querySelector('.tab[data-page="expenses"]').click();
reminderNode('reminder-form').addEventListener('submit', saveReminder);
reminderNode('cancel-reminder-edit').onclick = resetReminderForm;
reminderNode('reminder-date').value = vietnamDateInput();
document.querySelectorAll('[data-reminder-filter]').forEach(button => button.onclick = () => {
  reminderFilter = button.dataset.reminderFilter;
  document.querySelectorAll('[data-reminder-filter]').forEach(item => item.classList.toggle('active',item===button));
  renderReminderList();
});
document.querySelector('.tab[data-page="reminders"]').addEventListener('click', () => window.refreshReminderTasks?.());
window.refreshReminderTasks();
reminderNode('connect-telegram').onclick = connectTelegram;
reminderNode('disconnect-telegram').onclick = disconnectTelegram;
