(() => {
  const config = window.SUPABASE_CONFIG || {};
  const node = (id) => document.getElementById(id);
  const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const letters = 'ABCDEFGH';
  const progressKey = id => `quiz-progress:${id}`;
  const activeProgressKey = 'quiz-progress:active';
  let client = null, user = null, draft = [], parsedTitle = '', activeQuiz = null, sourceQuiz = null, selected = [], revealed = [], questionOutcomes = [], retrying = [], currentIndex = 0, totalCorrect = 0, progressStorageMode = 'local', quizCompleted = false;
  const notice = (text, error = false) => { const el = node('quiz-notice'); el.textContent = text; el.className = `quiz-notice show${error ? ' error' : ''}`; };
  const hideNotice = () => { node('quiz-notice').className = 'quiz-notice'; };
  const safeQuiz = (quiz) => ({
    id: quiz.id, title: quiz.title, questions: quiz.questions || [],
    ...(quiz.randomSet ? { randomSet: true, sourceQuestionCount: Number(quiz.sourceQuestionCount) || quiz.questions?.length || 0, shuffleOptions: quiz.shuffleOptions === true } : {})
  });
  function shuffled(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
    return copy;
  }

  function saveProgress() {
    if (!activeQuiz || quizCompleted) return false;
    const snapshot = JSON.stringify({ quiz: safeQuiz(activeQuiz), currentIndex, selected, revealed, questionOutcomes, retrying });
    let savedToLocal = false, savedToSession = false;
    try {
      localStorage.setItem(progressKey(activeQuiz.id), snapshot);
      localStorage.setItem(activeProgressKey, String(activeQuiz.id));
      savedToLocal = true;
    } catch (error) { console.warn('Không ghi được tiến độ vào bộ nhớ lâu dài của trình duyệt.', error); }
    try {
      sessionStorage.setItem(progressKey(activeQuiz.id), snapshot);
      sessionStorage.setItem(activeProgressKey, String(activeQuiz.id));
      savedToSession = true;
    } catch (error) { console.warn('Không ghi được tiến độ vào bộ nhớ phiên trình duyệt.', error); }
    progressStorageMode = savedToLocal ? 'local' : savedToSession ? 'session' : 'unavailable';
    return progressStorageMode !== 'unavailable';
  }
  function readStoredItem(key) {
    try { const value = sessionStorage.getItem(key); if (value) return value; } catch (_error) { }
    try { return localStorage.getItem(key); } catch (_error) { return null; }
  }
  function clearProgress(id, clearAnswers = true) {
    for (const name of ['sessionStorage', 'localStorage']) try {
      const storage = window[name];
      if (clearAnswers) storage.removeItem(progressKey(id));
      if (storage.getItem(activeProgressKey) === String(id)) storage.removeItem(activeProgressKey);
    } catch (error) { console.warn('Không xóa được tiến độ quiz đã lưu.', error); }
  }

  function normalizeLines(text) {
    return text.replace(/\u00a0/g, ' ').replace(/[\t ]+\n/g, '\n').replace(/\r/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);
  }
  function parseQuestions(text) {
    const lines = normalizeLines(text);
    const questions = [];
    let current = null;
    const finish = () => {
      if (current && current.prompt.trim()) {
        current.options = current.options.map(value => value.trim());
        while (current.options.length < 2) current.options.push('');
        questions.push({ prompt: current.prompt.trim(), options: current.options.slice(0, 8), correct: current.correct });
      }
      current = null;
    };
    const questionStart = /^(?:(?:câu|question|ques|q)\s*\d+\s*[.):\-]?|\d+\s*[.)])\s*(.*)$/i;
    const optionLine = /^([A-H])\s*[).:\-]\s*(.*)$/i;
    const answerLine = /^(?:đáp\s*án(?:\s+đúng)?|đáp\s*án\s+là|answer(?:\s+key)?|correct\s+answer)\s*[:\-]?\s*([A-H]|[1-8])\b/i;
    for (const raw of lines) {
      const line = raw.replace(/^\u2022\s*/, '');
      const q = line.match(questionStart);
      const option = line.match(optionLine);
      const answer = line.match(answerLine);
      if (q) {
        if (current) finish();
        current = { prompt: q[1] || '', options: [], correct: -1 };
        continue;
      }
      if (!current) {
        current = { prompt: line, options: [], correct: -1 };
        continue;
      }
      if (option) {
        const index = letters.indexOf(option[1].toUpperCase());
        while (current.options.length <= index) current.options.push('');
        current.options[index] = option[2];
        continue;
      }
      if (answer) {
        const key = answer[1].toUpperCase();
        current.correct = /^\d$/.test(key) ? Number(key) - 1 : letters.indexOf(key);
        continue;
      }
      if (/^đáp\s*án\s*[:\-]/i.test(line)) { current.correct = -1; continue; }
      if (current.options.length) current.options[current.options.length - 1] += `\n${line}`;
      else current.prompt += `${current.prompt ? '\n' : ''}${line}`;
    }
    finish();
    return questions.filter(q => q.prompt && q.options.filter(Boolean).length >= 2).map(q => ({ ...q, options: q.options.filter(Boolean) }));
  }

  function parseDocxHtml(html) {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const listQuestions = [...parsed.body.querySelectorAll('li')].flatMap(item => {
      const answerList = [...item.children].find(child => child.matches('ol,ul'));
      if (!answerList) return [];
      const answerItems = [...answerList.children].filter(child => child.matches('li'));
      if (answerItems.length < 2 || answerItems.some(answer => [...answer.children].some(child => child.matches('ol,ul')))) return [];
      const promptNode = item.cloneNode(true);
      [...promptNode.children].filter(child => child.matches('ol,ul')).forEach(child => child.remove());
      const prompt = promptNode.textContent.replace(/\u00a0/g, ' ').trim();
      if (!prompt) return [];
      const options = answerItems.map(answer => {
        const text = answer.textContent.replace(/\u00a0/g, ' ').trim();
        const walker = parsed.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        while (walker.nextNode()) if (walker.currentNode.textContent.trim()) textNodes.push(walker.currentNode);
        return { text, bold: textNodes.length > 0 && textNodes.every(node => node.parentElement?.closest('strong,b')) };
      }).filter(option => option.text);
      const boldOptions = options.map((option, index) => option.bold ? index : -1).filter(index => index >= 0);
      return options.length >= 2 ? [{ prompt, options: options.map(option => option.text).slice(0, 8), correct: boldOptions.length === 1 ? boldOptions[0] : -1 }] : [];
    });
    const paragraphs = [...parsed.body.querySelectorAll('p,li')].filter(item =>
      item.matches('li') ? ![...item.children].some(child => child.matches('ol,ul')) : !item.closest('li')
    ).map(p => {
      const text = p.textContent.replace(/\u00a0/g, ' ').trim();
      const walker = parsed.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) if (walker.currentNode.textContent.trim()) textNodes.push(walker.currentNode);
      const bold = textNodes.length > 0 && textNodes.every(node => node.parentElement?.closest('strong,b'));
      return { text, bold };
    });
    const blocks = [];
    let block = [];
    for (const paragraph of paragraphs) {
      if (!paragraph.text) { if (block.length) blocks.push(block); block = []; }
      else block.push(paragraph);
    }
    if (block.length) blocks.push(block);

    const questions = [];
    const finish = (prompt, options) => {
      if (!prompt || options.length < 2) return;
      const answers = options.map(option => option.text.trim());
      const boldOptions = options.map((option, index) => option.bold ? index : -1).filter(index => index >= 0);
      questions.push({ prompt: prompt.trim(), options: answers.slice(0, 8), correct: boldOptions.length === 1 ? boldOptions[0] : -1 });
    };
    const looksLikePrompt = text => /[?:]\s*$/.test(text) || /(?:^|\s)fm\s+là(?:\s|$)/i.test(text) || /\b(?:là|sau đây|nào)\s*[:?]?\s*$/i.test(text) || /^(?:hãy\s+cho\s+biết|hãy\s+tính|hãy\s+nêu|mạch\b|muốn\b|một\s+(?:mạch|máy|sợi|anten|đài)\b|các\s+(?:anten|mạch|thiết bị|hệ thống)|trong\s+lĩnh\s+vực|thông\s+tin\b|loại\s+sóng|hiệu\s+ứng|độ\s+|dải\s+tần|trở\s+kháng|anten\b|cho\s+1\s+anten|biết\s+điện\s+áp|nguyên\s+lý|hạn\s+chế|theo\s+icao)/i.test(text);
    const flatParagraphs = listQuestions.length > 20
      ? [...parsed.body.querySelectorAll('ol,ul')]
        .filter(list => !list.parentElement?.closest('li'))
        .flatMap(list => [...list.children].filter(item => item.matches('li') && ![...item.children].some(child => child.matches('ol,ul'))))
        .map(item => {
          const text = item.textContent.replace(/\u00a0/g, ' ').trim();
          const walker = parsed.createTreeWalker(item, NodeFilter.SHOW_TEXT);
          const textNodes = [];
          while (walker.nextNode()) if (walker.currentNode.textContent.trim()) textNodes.push(walker.currentNode);
          return { text, bold: textNodes.length > 0 && textNodes.every(node => node.parentElement?.closest('strong,b')) };
        })
      : blocks.length ? blocks.flat() : paragraphs;
    {
      const sourceBlock = flatParagraphs.filter(item => !(item.bold && /:\s*$/.test(item.text)) && !/^BAY HIỆU CHUẨN CHUNG\b/i.test(item.text));
      let prompt = '', options = [];
      for (const item of sourceBlock) {
        if (!prompt) { if (!item.bold && looksLikePrompt(item.text)) prompt = item.text; continue; }
        if (!item.bold && options.length >= 2 && looksLikePrompt(item.text) && (options.length >= 4 || /[?:]\s*$/.test(item.text))) {
          finish(prompt, options); prompt = item.text; options = []; continue;
        }
        options.push(item);
      }
      finish(prompt, options);
    }
    if (listQuestions.length > 20) {
      const seen = new Set(listQuestions.map(q => q.prompt.replace(/\s+/g, ' ').trim().toLocaleLowerCase()));
      return [...listQuestions, ...questions.filter(q => {
        const key = q.prompt.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })];
    }
    return questions;
  }

  async function extractFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const buffer = await file.arrayBuffer();
    if (ext === 'xlsx') {
      if (!window.XLSX) throw new Error('Chưa tải được bộ đọc Excel. Hãy kiểm tra kết nối mạng rồi thử lại.');
      const workbook = window.XLSX.read(buffer, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error('Workbook không có worksheet để nhập.');
      const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
      const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').trim().toLowerCase().replace(/\s+/g, ' ');
      let headerIndex = -1, headers = [];
      for (let i = 0; i < Math.min(rows.length, 20); i++) {
        const candidate = (rows[i] || []).map(normalize);
        if (candidate.some(x => x.includes('cau hoi')) && candidate.some(x => /^(dap an|dap an dung|answer|correct answer)$/.test(x))) { headerIndex = i; headers = candidate; break; }
      }
      if (headerIndex < 0) throw new Error('Không tìm thấy hàng tiêu đề. Cần có cột “Câu hỏi” và “Đáp án”.');
      const qCol = headers.findIndex(x => x.includes('cau hoi'));
      const answerCol = headers.findIndex(x => /^(dap an|dap an dung|answer|correct answer)$/.test(x));
      const numberCol = headers.findIndex(x => /^(tt|stt|so thu tu|number|no\.?|#)$/.test(x));
      const optionCols = letters.slice(0, 8).split('').map(letter => headers.findIndex(x => x === letter.toLowerCase() || new RegExp(`^(?:dap an|lua chon|phuong an|option)\\s+${letter.toLowerCase()}$`).test(x)));
      if (optionCols.slice(0, 2).some(i => i < 0)) throw new Error('Không nhận diện được ít nhất hai cột lựa chọn. Hãy đặt tiêu đề A, B, C, D hoặc “Đáp án A”, “Đáp án B”…');
      const output = [];
      for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i] || [];
        const prompt = String(row[qCol] ?? '').trim();
        if (!prompt) continue;
        const indexedOptions = optionCols.map((col, optionIndex) => ({ text: String(col >= 0 ? row[col] ?? '' : '').trim(), optionIndex })).filter(o => o.text);
        const rawAnswer = row[answerCol];
        const answerText = String(rawAnswer ?? '').trim().toUpperCase();
        let sourceAnswer = -1;
        if (typeof rawAnswer === 'number' && Number.isInteger(rawAnswer)) sourceAnswer = rawAnswer - 1;
        else if (/^[1-8]$/.test(answerText)) sourceAnswer = Number(answerText) - 1;
        else if (/^[A-H]$/.test(answerText)) sourceAnswer = letters.indexOf(answerText);
        const mappedCorrect = indexedOptions.findIndex(o => o.optionIndex === sourceAnswer);
        output.push({ prompt, options: indexedOptions.map(o => o.text), correct: mappedCorrect, sourceNumber: numberCol >= 0 ? String(row[numberCol] || output.length + 1) : String(output.length + 1) });
      }
      return output;
    }
    if (ext === 'docx') {
      if (!window.mammoth) throw new Error('Chưa tải được bộ đọc Word. Hãy kiểm tra kết nối mạng rồi thử lại.');
      const result = await window.mammoth.convertToHtml({ arrayBuffer: buffer });
      return parseDocxHtml(result.value);
    }
    if (ext === 'pdf') {
      if (!window.pdfjsLib) throw new Error('Chưa tải được bộ đọc PDF. Hãy kiểm tra kết nối mạng rồi thử lại.');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
      const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        let line = '', lastY = null;
        for (const item of content.items) {
          const y = Math.round(item.transform?.[5] || 0);
          if (lastY !== null && Math.abs(y - lastY) > 3) { line += '\n'; }
          else if (line && !line.endsWith('\n')) line += ' ';
          line += item.str || '';
          lastY = y;
        }
        pages.push(line);
      }
      return pages.join('\n');
    }
    throw new Error('Chỉ hỗ trợ file .xlsx, .docx và .pdf.');
  }

  function renderEditor() {
    node('quiz-question-count').textContent = `${draft.length} câu hỏi`;
    node('quiz-question-editor').innerHTML = draft.map((q, qi) => `<article class="quiz-edit-question" data-q-index="${qi}"><div class="quiz-edit-head"><span>CÂU ${escapeHTML(q.sourceNumber || qi + 1)}</span><button class="quiz-remove-question" type="button" data-remove-question="${qi}">Xóa câu</button></div><textarea class="quiz-question-text" data-prompt="${qi}" aria-label="Nội dung câu ${qi + 1}" placeholder="Nhập câu hỏi">${escapeHTML(q.prompt)}</textarea><div class="quiz-option-list">${q.options.map((option, oi) => `<label class="quiz-option-row${q.correct === oi ? ' correct' : ''}"><input type="radio" name="correct-${qi}" data-correct-q="${qi}" value="${oi}" ${q.correct === oi ? 'checked' : ''} aria-label="Đáp án đúng ${letters[oi]}"><span class="quiz-option-label">${letters[oi]}.</span><input class="quiz-option-input" data-option-q="${qi}" data-option-i="${oi}" value="${escapeHTML(option)}" placeholder="Lựa chọn ${letters[oi]}" aria-label="Lựa chọn ${letters[oi]}"></label>`).join('')}</div></article>`).join('');
    node('quiz-preview').classList.toggle('is-hidden', !draft.length);
  }
  function validateDraft() {
    if (!draft.length) return 'Chưa có câu hỏi nào để lưu.';
    for (let i = 0; i < draft.length; i++) {
      const q = draft[i];
      if (!q.prompt.trim()) return `Câu ${i + 1} đang để trống.`;
      if (q.options.length < 2 || q.options.some(o => !o.trim())) return `Câu ${i + 1} cần có ít nhất 2 lựa chọn và không để trống.`;
      if (q.correct < 0 || q.correct >= q.options.length) return `Hãy đánh dấu đáp án đúng cho câu ${i + 1}.`;
    }
    return '';
  }
  function pinCode() { return String(Math.floor(100000 + Math.random() * 900000)); }
  async function createQuiz() {
    hideNotice();
    if (!user) { notice('Đăng nhập để lưu quiz và tạo đường dẫn chia sẻ.', true); return; }
    const title = node('quiz-title').value.trim() || parsedTitle.replace(/\.[^.]+$/, '') || 'Bộ câu hỏi mới';
    const problem = validateDraft();
    if (problem) { notice(problem, true); return; }
    const button = node('quiz-save'); button.disabled = true; button.textContent = 'Đang lưu…';
    const questionData = draft.map(q => ({ prompt: q.prompt.trim(), options: q.options.map(x => x.trim()), correct: q.correct }));
    let result;
    for (let attempt = 0; attempt < 4; attempt++) {
      result = await client.from('quizzes').insert({ owner_id: user.id, title, pin: pinCode(), question_data: questionData }).select('id,title,pin,question_data,created_at').single();
      if (!result.error || result.error.code !== '23505') break;
    }
    button.disabled = false; button.innerHTML = 'Lưu và tạo mã chia sẻ <span>→</span>';
    if (result.error) { notice(`Không lưu được quiz: ${result.error.message}. Nếu vừa cài tính năng, hãy chạy supabase/quiz.sql.`, true); return; }
    showShare(result.data);
    await loadLibrary();
    notice('Đã lưu bộ quiz. Hãy gửi đường dẫn hoặc mã PIN cho người học.');
  }
  function showShare(quiz) {
    const card = node('quiz-share-card');
    const url = new URL(window.location.href); url.search = ''; url.hash = ''; url.searchParams.set('quiz', quiz.id);
    card.dataset.url = url.toString(); card.dataset.pin = quiz.pin;
    card.innerHTML = `<h3 class="quiz-share-title">${escapeHTML(quiz.title)}</h3><div class="quiz-share-meta">Đã sẵn sàng để chia sẻ</div><div class="quiz-share-code">${escapeHTML(quiz.pin)}</div><div class="quiz-share-link">${escapeHTML(url.toString())}</div><div class="quiz-share-actions"><button class="quiz-mini-button" id="quiz-copy-link" type="button">Sao chép link</button><button class="quiz-mini-button" id="quiz-copy-pin" type="button">Sao chép PIN</button></div>`;
    card.classList.remove('is-hidden');
    node('quiz-copy-link').onclick = () => copyText(url.toString(), 'Đã sao chép link chia sẻ.');
    node('quiz-copy-pin').onclick = () => copyText(quiz.pin, 'Đã sao chép mã PIN.');
  }
  async function copyText(text, message) {
    try { await navigator.clipboard.writeText(text); notice(message); }
    catch { notice(`Không sao chép được tự động. Bạn có thể chọn và sao chép: ${text}`, true); }
  }

  async function loadLibrary() {
    const box = node('quiz-library');
    if (!user || !client) { box.innerHTML = '<div class="quiz-empty">Đăng nhập để xem và quản lý các bộ quiz của bạn.</div>'; return; }
    const { data, error } = await client.from('quizzes').select('id,title,pin,question_data,created_at').eq('owner_id', user.id).order('created_at', { ascending: false });
    if (error) { box.innerHTML = `<div class="quiz-empty">Chưa tải được danh sách quiz. Hãy chạy supabase/quiz.sql nếu đây là lần cài đầu.</div>`; return; }
    if (!data?.length) { box.innerHTML = '<div class="quiz-empty">Chưa có bộ quiz nào. Tải file Word hoặc PDF để tạo bộ đầu tiên.</div>'; return; }
    box.innerHTML = data.map(q => `<div class="quiz-library-item"><div><div class="quiz-library-title">${escapeHTML(q.title)}</div><div class="quiz-library-meta">${q.question_data?.length || 0} câu · PIN ${escapeHTML(q.pin)}</div></div><div class="quiz-library-actions"><button class="quiz-mini-button" data-open-quiz="${q.id}" type="button">Học</button><button class="quiz-mini-button" data-share-quiz="${q.id}" type="button">Chia sẻ</button><button class="quiz-mini-button quiz-delete-button" data-delete-quiz="${q.id}" type="button" aria-label="Xóa bộ ${escapeHTML(q.title)}">Xóa</button></div></div>`).join('');
    box.querySelectorAll('[data-open-quiz]').forEach(b => b.onclick = () => openById(b.dataset.openQuiz));
    box.querySelectorAll('[data-share-quiz]').forEach(b => b.onclick = () => showShare(data.find(q => q.id === b.dataset.shareQuiz)));
    box.querySelectorAll('[data-delete-quiz]').forEach(b => b.onclick = () => deleteQuiz(data.find(q => q.id === b.dataset.deleteQuiz), b));
  }

  async function deleteQuiz(quiz, button) {
    if (!quiz || !user || !client) return;
    const confirmed = window.confirm(`Bạn có chắc muốn xóa bộ “${quiz.title}”? Bộ này sẽ không còn mở được bằng link hoặc mã PIN; lịch sử làm bài liên quan cũng bị xóa. Thao tác này không thể hoàn tác.`);
    if (!confirmed) return;
    button.disabled = true;
    const { data, error } = await client.from('quizzes').delete().eq('id', quiz.id).eq('owner_id', user.id).select('id').maybeSingle();
    if (error) {
      button.disabled = false;
      notice(`Không xóa được bộ quiz: ${error.message}`, true);
      return;
    }
    if (!data) {
      button.disabled = false;
      notice('Không tìm thấy bộ quiz hoặc bạn không có quyền xóa bộ này.', true);
      await loadLibrary();
      return;
    }
    clearProgress(quiz.id);
    await loadLibrary();
    notice('Đã xóa bộ quiz và lịch sử làm bài liên quan.');
  }

  function renderAuthGate() {
    const container = node('quiz-library');
    container.innerHTML = `<div class="quiz-auth-gate"><h3>Đăng nhập để lưu quiz</h3><p>Bạn có thể dùng cùng email và mật khẩu đã tạo ở mục Chia tiền chi tiêu. Quiz đã chia sẻ vẫn mở được bằng link hoặc mã PIN.</p><form id="quiz-auth-form" class="quiz-auth-form"><label class="field-label">EMAIL<input id="quiz-auth-email" class="quiz-input" type="email" autocomplete="email" required placeholder="ten@email.com"></label><label class="field-label">MẬT KHẨU<input id="quiz-auth-password" class="quiz-input" type="password" minlength="8" autocomplete="current-password" required placeholder="Ít nhất 8 ký tự"></label><div class="quiz-auth-actions"><button class="quiz-mini-button" type="submit">Đăng nhập</button><button class="quiz-mini-button" type="button" id="quiz-auth-signup">Tạo tài khoản</button></div></form></div>`;
    node('quiz-auth-form').onsubmit = async e => { e.preventDefault(); const { data, error } = await client.auth.signInWithPassword({ email: node('quiz-auth-email').value.trim(), password: node('quiz-auth-password').value }); if (error) notice(error.message, true); else { user = data.user; await loadLibrary(); notice('Đã đăng nhập. Bạn có thể lưu và quản lý quiz.'); } };
    node('quiz-auth-signup').onclick = async () => { const email = node('quiz-auth-email').value.trim(), password = node('quiz-auth-password').value; if (!email || password.length < 8) { notice('Nhập email và mật khẩu ít nhất 8 ký tự để tạo tài khoản.', true); return; } const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: window.location.href.split('#')[0] } }); if (error) notice(error.message, true); else if (data.session) { user = data.user; await loadLibrary(); notice('Đã tạo tài khoản.'); } else notice('Đã gửi thư xác nhận. Xác nhận email rồi quay lại đăng nhập.'); };
  }

  async function openById(id) {
    hideNotice();
    const { data, error } = await client.rpc('quiz_get_public', { p_quiz_id: id });
    if (error || !data) { notice('Không tìm thấy bộ quiz này. Hãy kiểm tra lại đường dẫn hoặc cài đặt supabase/quiz.sql.', true); return; }
    startQuiz(data);
  }
  async function openByPin(pin) {
    hideNotice();
    const { data, error } = await client.rpc('quiz_join_by_pin', { p_pin: pin });
    if (error || !data) { notice('Không tìm thấy mã PIN này. Kiểm tra đủ 6 chữ số hoặc hỏi người tạo bộ quiz.', true); return; }
    startQuiz(data);
  }
  function startQuiz(data, { restore = true } = {}) {
    const incomingQuiz = safeQuiz(data);
    if (!incomingQuiz.randomSet) sourceQuiz = incomingQuiz;
    let quizToStart = incomingQuiz, saved = null;
    if (restore) {
      try {
        saved = JSON.parse(readStoredItem(progressKey(incomingQuiz.id)) || 'null');
        if (saved?.quiz?.id === incomingQuiz.id && saved.selected?.length === saved.quiz.questions?.length) {
          if (incomingQuiz.randomSet || saved.quiz.randomSet) quizToStart = safeQuiz(saved.quiz);
          else if (saved.selected.length === incomingQuiz.questions.length) quizToStart = incomingQuiz;
        }
      } catch (error) { console.warn('Không khôi phục được tiến độ quiz đã lưu.', error); }
    }
    activeQuiz = quizToStart; quizCompleted = false; currentIndex = 0; selected = Array(activeQuiz.questions.length).fill(-1); revealed = Array(activeQuiz.questions.length).fill(null); questionOutcomes = Array(activeQuiz.questions.length).fill(null); retrying = Array(activeQuiz.questions.length).fill(false); totalCorrect = 0;
    if (restore && saved?.quiz?.id === activeQuiz.id && saved.selected?.length === activeQuiz.questions.length) {
      currentIndex = Math.max(0, Math.min(Number(saved.currentIndex) || 0, activeQuiz.questions.length - 1));
      selected = saved.selected.map((answer, i) => Number.isInteger(answer) && answer >= -1 && answer < activeQuiz.questions[i].options.length ? answer : -1);
      revealed = Array.from({ length: activeQuiz.questions.length }, (_v, i) => Number.isInteger(saved.revealed?.[i]) ? saved.revealed[i] : null);
      questionOutcomes = Array.from({ length: activeQuiz.questions.length }, (_v, i) => typeof saved.questionOutcomes?.[i] === 'boolean' ? saved.questionOutcomes[i] : null);
      retrying = Array.from({ length: activeQuiz.questions.length }, (_v, i) => saved.retrying?.[i] === true);
    }
    node('quiz-workspace').classList.add('is-hidden'); node('quiz-play').classList.remove('is-hidden');
    saveProgress();
    renderQuestion();
    document.querySelector('.tab[data-page="quizzes"]').click();
    node('quiz-play').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function questionStatus(index) {
    if (retrying[index]) return 'unanswered';
    if (questionOutcomes[index] === true) return 'correct';
    if (questionOutcomes[index] === false) return 'wrong';
    return 'unanswered';
  }
  function renderQuestionHistory() {
    const statuses = activeQuiz.questions.map((_q, index) => questionStatus(index));
    const correctCount = statuses.filter(status => status === 'correct').length;
    const wrongCount = statuses.filter(status => status === 'wrong').length;
    const saveHint = progressStorageMode === 'local' ? 'Đã tự lưu trên thiết bị này. Chạm số để mở câu.' : progressStorageMode === 'session' ? 'Đã lưu tạm trong phiên trình duyệt này. Chạm số để mở câu.' : 'Không lưu được tiến độ. Trình duyệt đang chặn bộ nhớ trang web.';
    return `<aside class="quiz-history-panel" aria-label="Lịch sử câu hỏi"><div class="quiz-history-heading"><div><div class="card-kicker">TIẾN ĐỘ CÂU HỎI</div><h4>Lịch sử của bạn</h4></div><span>${activeQuiz.questions.length}</span></div><p class="quiz-history-hint">${saveHint}</p><div class="quiz-history-legend"><span><i class="wrong"></i>Cần làm lại</span><span><i class="correct"></i>Đã đúng</span><span><i class="unanswered"></i>Chưa làm</span></div><div class="quiz-history-grid" aria-label="Danh sách tất cả ${activeQuiz.questions.length} câu">${statuses.map((status, index) => `<button class="quiz-history-number ${status}${index === currentIndex ? ' current' : ''}" type="button" data-nav-question="${index}" aria-label="Câu ${index + 1}: ${status === 'correct' ? 'đã trả lời đúng' : status === 'wrong' ? 'cần làm lại' : 'chưa làm'}" aria-current="${index === currentIndex ? 'step' : 'false'}">${index + 1}</button>`).join('')}</div><div class="quiz-history-summary"><span><strong>${correctCount}</strong> đúng</span><span><strong>${wrongCount}</strong> cần làm lại</span><span>${activeQuiz.questions.length - correctCount - wrongCount} chưa làm</span></div></aside>`;
  }
  function goToQuestion(index) {
    if (!activeQuiz || index < 0 || index >= activeQuiz.questions.length) return;
    if (questionStatus(index) === 'wrong') { retrying[index] = true; selected[index] = -1; revealed[index] = null; }
    currentIndex = index;
    saveProgress();
    renderQuestion();
    node('quiz-play').querySelector(`[data-nav-question="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function retryCurrentQuestion() {
    retrying[currentIndex] = true;
    selected[currentIndex] = -1;
    revealed[currentIndex] = null;
    saveProgress();
    renderQuestion();
  }
  function renderQuestion() {
    if (!activeQuiz) return;
    if (currentIndex >= activeQuiz.questions.length) { renderResult(); return; }
    const previousHistoryScroll = node('quiz-play').querySelector('.quiz-history-grid')?.scrollTop ?? null;
    const q = activeQuiz.questions[currentIndex];
    const statuses = activeQuiz.questions.map((_item, index) => questionStatus(index));
    const answeredCount = statuses.filter((status, index) => status !== 'unanswered' && !retrying[index]).length;
    totalCorrect = statuses.filter(status => status === 'correct').length;
    const wrongCount = statuses.filter(status => status === 'wrong').length;
    const remainingCount = activeQuiz.questions.length - answeredCount;
    const pct = Math.round((answeredCount / activeQuiz.questions.length) * 100);
    const isAnswered = selected[currentIndex] >= 0 && revealed[currentIndex] !== null;
    const correctIndex = revealed[currentIndex];
    const isCorrect = isAnswered && correctIndex >= 0 && selected[currentIndex] === correctIndex;
    const questionLabel = isCorrect ? 'Câu trả lời trước của bạn đã đúng.' : isAnswered && correctIndex >= 0 ? `Chưa đúng. Đáp án là ${letters[correctIndex]}.` : isAnswered ? 'Đã ghi nhận lựa chọn.' : '';
    const nextLabel = currentIndex + 1 === activeQuiz.questions.length ? (remainingCount ? `Còn ${remainingCount} câu chưa làm` : 'Xem kết quả') : 'Câu tiếp theo';
    const nextDisabled = currentIndex + 1 === activeQuiz.questions.length && remainingCount > 0;
    const randomButtonText = activeQuiz.randomSet ? `Cả bộ ${sourceQuiz?.questions.length || activeQuiz.sourceQuestionCount} câu` : 'Câu hỏi ngẫu nhiên';
    const playSubtitle = activeQuiz.randomSet ? `Lượt ngẫu nhiên · ${activeQuiz.questions.length}/${activeQuiz.sourceQuestionCount} câu${activeQuiz.shuffleOptions ? ' · đã xáo đáp án' : ''}` : 'Chạm số câu bên phải để làm lại, xem lại hoặc chuyển nhanh';
    node('quiz-play').innerHTML = `<div class="quiz-play-head"><div><h3 class="quiz-play-title">${escapeHTML(activeQuiz.title)}</h3><div class="quiz-play-subtitle">${escapeHTML(playSubtitle)}</div></div><div class="quiz-play-actions"><button class="quiz-random-trigger" id="quiz-random" type="button">⤨ &nbsp; ${randomButtonText}</button><button class="quiz-restart-trigger" id="quiz-restart" type="button">↻ &nbsp; Làm lại từ đầu</button><button class="text-button" id="quiz-close-play" type="button">Thoát</button></div></div><div class="quiz-play-layout"><section class="quiz-play-main"><div class="quiz-progress"><div class="quiz-progress-fill" style="width:${pct}%"></div></div><div class="quiz-progress-label"><span>Câu ${currentIndex + 1} / ${activeQuiz.questions.length} · Đã làm ${answeredCount}</span><span>Đúng ${totalCorrect} · Cần làm lại ${wrongCount}</span></div><div class="quiz-question-prompt">${escapeHTML(q.prompt)}</div><div class="quiz-answer-list">${q.options.map((o, oi) => `<button class="quiz-answer-button${isAnswered && correctIndex === oi ? ' correct' : ''}${isAnswered && selected[currentIndex] === oi && !isCorrect ? ' incorrect' : ''}" data-answer="${oi}" type="button" ${isAnswered ? 'disabled' : ''}><span class="quiz-answer-letter">${letters[oi]}</span><span>${escapeHTML(o)}</span></button>`).join('')}</div><div class="quiz-answer-feedback${isAnswered ? (isCorrect ? ' good' : ' bad') : ''}">${escapeHTML(questionLabel)}</div><div class="quiz-next-row"><button id="quiz-previous" class="secondary-button" type="button" ${currentIndex === 0 ? 'disabled' : ''}>← Câu trước</button><button id="quiz-retry-question" class="secondary-button" type="button" ${isAnswered ? '' : 'disabled'}>${isAnswered ? 'Làm lại câu này' : 'Hãy chọn đáp án'}</button><button id="quiz-next" class="primary-button" type="button" ${nextDisabled ? 'disabled' : ''}>${nextLabel} <span>→</span></button></div></section>${renderQuestionHistory()}</div>`;
    if (previousHistoryScroll !== null) node('quiz-play').querySelector('.quiz-history-grid').scrollTop = previousHistoryScroll;
    const restartDialog = document.createElement("dialog");
    restartDialog.id = "quiz-restart-dialog";
    restartDialog.className = "quiz-restart-dialog";
    restartDialog.setAttribute("aria-labelledby", "quiz-restart-title");
    restartDialog.innerHTML = `<form method="dialog" class="quiz-restart-card"><div class="quiz-restart-mark">↻</div><h3 id="quiz-restart-title">Làm lại bộ quiz từ đầu?</h3><p>Tiến độ và đáp án đã làm sẽ được đặt lại. Bạn sẽ bắt đầu lại từ câu 1.</p><div class="quiz-restart-actions"><button class="secondary-button" type="submit">Giữ tiến độ</button><button class="primary-button" id="quiz-restart-confirm" type="button">Bắt đầu lại</button></div></form>`;
    node("quiz-play").append(restartDialog);
    node("quiz-restart").onclick = () => restartDialog.showModal();
    node("quiz-restart-confirm").onclick = () => {
      const quizId = activeQuiz.id;
      restartDialog.close(); clearProgress(quizId);
      currentIndex = 0; selected = Array(activeQuiz.questions.length).fill(-1); revealed = Array(activeQuiz.questions.length).fill(null);
      questionOutcomes = Array(activeQuiz.questions.length).fill(null); retrying = Array(activeQuiz.questions.length).fill(false); totalCorrect = 0; quizCompleted = false;
      saveProgress(); renderQuestion(); node("quiz-play").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const randomDialog = document.createElement("dialog");
    randomDialog.id = "quiz-random-dialog";
    randomDialog.className = "quiz-restart-dialog quiz-random-dialog";
    randomDialog.setAttribute("aria-labelledby", "quiz-random-title");
    const poolSize = sourceQuiz?.questions.length || activeQuiz.questions.length;
    randomDialog.innerHTML = `<form method="dialog" class="quiz-restart-card quiz-random-card"><div class="quiz-restart-mark">⤨</div><h3 id="quiz-random-title">Tạo lượt câu hỏi ngẫu nhiên</h3><p>Chọn số câu từ ngân hàng ${poolSize} câu. Câu hỏi sẽ được trộn thứ tự.</p><label class="quiz-random-label" for="quiz-random-count">SỐ CÂU HỎI</label><input id="quiz-random-count" class="quiz-random-count" type="number" inputmode="numeric" min="1" max="${poolSize}" step="1" value="${Math.min(50, poolSize)}" required><label class="quiz-random-check"><input id="quiz-random-shuffle" type="checkbox" ${activeQuiz.randomSet && activeQuiz.shuffleOptions ? 'checked' : ''}><span>Xáo trộn thứ tự đáp án</span></label><p id="quiz-random-error" class="quiz-random-error" role="alert"></p><div class="quiz-restart-actions"><button class="secondary-button" type="submit">Hủy</button><button class="primary-button" id="quiz-random-start" type="button">Tạo đề ngẫu nhiên</button></div></form>`;
    node("quiz-play").append(randomDialog);
    node("quiz-random").onclick = () => {
      if (activeQuiz.randomSet && sourceQuiz) {
        const id = activeQuiz.id; clearProgress(id); startQuiz(sourceQuiz, { restore: false });
      } else randomDialog.showModal();
    };
    node("quiz-random-start").onclick = () => {
      const count = Number(node("quiz-random-count").value), sourceQuestions = sourceQuiz?.questions || [];
      if (!Number.isInteger(count) || count < 1 || count > sourceQuestions.length) {
        node("quiz-random-error").textContent = `Nhập số nguyên từ 1 đến ${sourceQuestions.length}.`;
        return;
      }
      const shuffleOptions = node("quiz-random-shuffle").checked;
      const sourceIndexes = shuffled(sourceQuestions.map((_question, index) => index)).slice(0, count);
      const sampledQuestions = sourceIndexes.map(sourceIndex => {
        const question = sourceQuestions[sourceIndex];
        const optionOrder = question.options.map((_option, index) => index);
        if (shuffleOptions) shuffled(optionOrder).forEach((value, index) => { optionOrder[index] = value; });
        return { prompt: question.prompt, options: optionOrder.map(index => question.options[index]), sourceIndex, optionOrder };
      });
      activeQuiz = { ...safeQuiz(sourceQuiz), questions: sampledQuestions, randomSet: true, sourceQuestionCount: sourceQuestions.length, shuffleOptions };
      currentIndex = 0; selected = Array(count).fill(-1); revealed = Array(count).fill(null); questionOutcomes = Array(count).fill(null); retrying = Array(count).fill(false); totalCorrect = 0; quizCompleted = false;
      randomDialog.close(); clearProgress(activeQuiz.id); saveProgress(); renderQuestion(); node("quiz-play").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    node('quiz-close-play').onclick = () => { clearProgress(activeQuiz.id, false); activeQuiz = null; node('quiz-play').classList.add('is-hidden'); node('quiz-workspace').classList.remove('is-hidden'); };
    node('quiz-play').querySelectorAll('[data-answer]').forEach(button => button.onclick = () => chooseAnswer(Number(button.dataset.answer)));
    node('quiz-play').querySelectorAll('[data-nav-question]').forEach(button => button.onclick = () => goToQuestion(Number(button.dataset.navQuestion)));
    node('quiz-previous').onclick = () => goToQuestion(currentIndex - 1);
    node('quiz-retry-question').onclick = retryCurrentQuestion;
    node('quiz-next').onclick = () => { if (currentIndex + 1 === activeQuiz.questions.length) currentIndex = activeQuiz.questions.length; else currentIndex++; saveProgress(); renderQuestion(); };
  }
  async function chooseAnswer(index) {
    if (selected[currentIndex] >= 0) return;
    const questionIndex = currentIndex, quizId = activeQuiz.id;
    const question = activeQuiz.questions[questionIndex];
    const sourceQuestionIndex = Number.isInteger(question.sourceIndex) ? question.sourceIndex : questionIndex;
    const sourceAnswerIndex = Array.isArray(question.optionOrder) ? question.optionOrder[index] : index;
    selected[questionIndex] = index;
    const { data, error } = await client.rpc('quiz_check_answer', { p_quiz_id: quizId, p_question_index: sourceQuestionIndex, p_answer_index: sourceAnswerIndex });
    if (error || !data || typeof data.correct_index !== 'number') {
      selected[questionIndex] = -1;
      if (currentIndex === questionIndex) {
        node('quiz-answer-feedback').textContent = 'Chưa kiểm tra được đáp án. Hãy thử lại.';
        node('quiz-answer-feedback').className = 'quiz-answer-feedback bad';
      }
      return;
    }
    const displayedCorrectIndex = Array.isArray(question.optionOrder) ? question.optionOrder.indexOf(data.correct_index) : data.correct_index;
    revealed[questionIndex] = displayedCorrectIndex;
    questionOutcomes[questionIndex] = index === displayedCorrectIndex;
    retrying[questionIndex] = false;
    saveProgress();
    renderQuestion();
  }
  async function renderResult() {
    quizCompleted = true;
    clearProgress(activeQuiz.id);
    let data = null, error = null;
    if (!activeQuiz.randomSet) ({ data, error } = await client.rpc('quiz_submit_attempt', { p_quiz_id: activeQuiz.id, p_answers: selected }));
    const correct = activeQuiz.randomSet ? totalCorrect : data?.score ?? totalCorrect;
    const total = activeQuiz.questions.length;
    const pct = total ? Math.round(correct / total * 100) : 0;
    const message = pct === 100 ? 'Bạn đã nắm rất chắc nội dung này.' : pct >= 70 ? 'Rất khá! Ôn lại vài câu chưa đúng nhé.' : 'Bạn có thể làm lại để ghi nhớ tốt hơn.';
    const review = activeQuiz.questions.map((q, i) => { const right = data?.correct_answers?.[i] ?? revealed[i]; return `<div class="quiz-review-item"><strong>${i + 1}. ${escapeHTML(q.prompt)}</strong>${selected[i] >= 0 ? `Bạn chọn: ${letters[selected[i]]}. ${escapeHTML(q.options[selected[i]])}` : 'Bạn chưa chọn đáp án'}${right >= 0 ? `<br>Đáp án đúng: ${letters[right]}. ${escapeHTML(q.options[right])}` : ''}</div>`; }).join('');
    const resultSubtitle = activeQuiz.randomSet ? 'Kết quả lượt ngẫu nhiên' : error ? 'Kết quả trong lượt học này' : 'Đã lưu kết quả lượt học';
    node('quiz-play').innerHTML = `<div class="quiz-play-head"><div><h3 class="quiz-play-title">${escapeHTML(activeQuiz.title)}</h3><div class="quiz-play-subtitle">${resultSubtitle}</div></div><button class="text-button" id="quiz-close-result" type="button">Đóng</button></div><div class="quiz-result"><div class="quiz-result-mark">${pct >= 70 ? '✓' : '↻'}</div><h3>Hoàn thành!</h3><div class="quiz-result-score">${correct} / ${total}</div><div class="quiz-result-copy">${pct}% câu đúng · ${message}</div><button id="quiz-retry" class="primary-button" type="button">Học lại bộ này <span>↻</span></button></div><div class="quiz-review">${review}</div>`;
    node('quiz-close-result').onclick = () => { clearProgress(activeQuiz.id); activeQuiz = null; node('quiz-play').classList.add('is-hidden'); node('quiz-workspace').classList.remove('is-hidden'); };
    node('quiz-retry').onclick = () => startQuiz(activeQuiz, { restore: false });
  }

  async function init() {
    const configOk = window.supabase?.createClient && config.url?.startsWith('https://') && config.publishableKey;
    if (!configOk) { notice('Dịch vụ lưu trữ quiz chưa được cấu hình.', true); return; }
    client = window.supabase.createClient(config.url, config.publishableKey);
    const { data } = await client.auth.getSession(); user = data?.session?.user || null;
    if (user) loadLibrary(); else renderAuthGate();
    client.auth.onAuthStateChange((_event, session) => { user = session?.user || null; if (user) loadLibrary(); else renderAuthGate(); });
    const quizId = new URLSearchParams(window.location.search).get('quiz');
    if (quizId) openById(quizId);
    else {
      try {
        const savedId = readStoredItem(activeProgressKey);
        const saved = savedId && JSON.parse(readStoredItem(progressKey(savedId)) || 'null');
        if (saved?.quiz?.id === savedId) {
          if (saved.quiz.randomSet) openById(savedId);
          else startQuiz(saved.quiz);
        }
      } catch (error) { console.warn('Không khôi phục được quiz đang học.', error); }
    }
  }

  window.addEventListener('pagehide', saveProgress);

  node('quiz-file').addEventListener('change', async e => {
    const file = e.target.files?.[0]; if (!file) return;
    hideNotice(); node('quiz-title').value = file.name.replace(/\.[^.]+$/, ''); parsedTitle = file.name;
    try {
      notice('Đang đọc tài liệu…');
      const extracted = await extractFile(file);
      draft = Array.isArray(extracted) ? extracted : parseQuestions(extracted);
      if (!draft.length) { node('quiz-preview').classList.add('is-hidden'); notice('Chưa nhận diện được câu hỏi. Hãy dùng dạng: Câu 1: ...; A. ...; B. ...; Đáp án: A. Bạn cũng có thể tự thêm câu bằng nút Thêm câu.', true); return; }
      renderEditor();
      const missing = draft.filter(q => q.correct < 0 || q.correct >= q.options.length).length;
        notice(`Đã nhận diện ${draft.length} câu hỏi${missing ? ` · ${missing} câu cần bạn đánh dấu đáp án đúng` : ''}. Vui lòng kiểm tra lại trước khi lưu.`);
    } catch (error) { notice(error.message || 'Không đọc được file này.', true); }
  });
  node('quiz-add-question').onclick = () => { draft.push({ prompt: '', options: ['', '', '', ''], correct: -1 }); renderEditor(); };
  node('quiz-question-editor').addEventListener('input', e => {
    if (e.target.matches('[data-prompt]')) draft[Number(e.target.dataset.prompt)].prompt = e.target.value;
    if (e.target.matches('[data-option-q]')) draft[Number(e.target.dataset.optionQ)].options[Number(e.target.dataset.optionI)] = e.target.value;
  });
  node('quiz-question-editor').addEventListener('change', e => { if (e.target.matches('[data-correct-q]')) { draft[Number(e.target.dataset.correctQ)].correct = Number(e.target.value); renderEditor(); } });
  node('quiz-question-editor').addEventListener('click', e => { const b = e.target.closest('[data-remove-question]'); if (b) { draft.splice(Number(b.dataset.removeQuestion), 1); renderEditor(); } });
  node('quiz-save').onclick = createQuiz;
  node('quiz-refresh').onclick = loadLibrary;
  node('quiz-join-form').onsubmit = e => { e.preventDefault(); openByPin(node('quiz-pin').value.trim()); };
  node('quiz-pin').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  document.querySelectorAll('.tab[data-page="quizzes"]').forEach(tab => tab.addEventListener('click', () => { if (user) loadLibrary(); }));
  init();
})();
