'use strict';

const roomTabs = [['plan','План'],['chat','Чат'],['board','Доска'],['words','Слова']];
const roomTables = ['classroom_messages','classroom_tools','classroom_vocabulary'];
const blankTools = {board:'',show_pinyin:true,show_translation:true,timer_ends_at:null};
let roomState = null;
let roomTab = 'plan';
let roomFocus = false;
let roomTimer = null;

function beginRoomTools(id) {
  roomState = {id,messages:[],tools:{...blankTools},words:[],drafts:{},loaded:false,studentView:'lesson',studentSection:null,homework:null};
  roomTab = 'plan';
  roomFocus = false;
  clearInterval(roomTimer);
  roomTimer = setInterval(drawRoomClock,1000);
}

function endRoomTools() {
  clearInterval(roomTimer);
  roomState = null;
}

function roomClock() {
  const remaining = Math.max(0,Math.ceil((Date.parse(roomState?.tools.timer_ends_at) - Date.now()) / 1000));
  return Number.isFinite(remaining) ? String(Math.floor(remaining/60)).padStart(2,'0') + ':' +
    String(remaining%60).padStart(2,'0') : '';
}

function drawRoomClock() {
  const clock = byId('classroom-clock');
  if (clock) {
    const value = roomClock();
    if (clock.textContent !== value) clock.textContent = value;
    clock.hidden = !value;
  }
}

function draftValue(key, fallback = '') {
  return E(roomState?.drafts[key] ?? fallback);
}

function roomWords(words, tools = blankTools) {
  if (!words.length) return '<p class="quiet">Слова ещё не добавлены.</p>';
  return '<ul class="room-word-list">' + words.map((word,index) =>
    '<li><div><strong lang="zh">' + E(word.hanzi) + '</strong>' +
    (tools.show_pinyin && word.pinyin ? '<small>' + E(word.pinyin) + '</small>' : '') +
    (tools.show_translation && word.translation ? '<span>' + E(word.translation) + '</span>' : '') +
    '</div>' + control('room-say-' + index,'Озвучить') + '</li>'
  ).join('') + '</ul>';
}

function chatLanguageControl() {
  return '<button type="button" data-action="chat-language" aria-expanded="false">Пиньинь и перевод</button>' +
    '<div class="chat-language" hidden role="status"></div>';
}

function roomChatList() {
  if (!roomState?.messages.length) return '<p class="quiet">Пока нет сообщений.</p>';
  return roomState.messages.map(message => {
    const mine = message.sender_id === studioOwner;
    return '<div class="room-message' + (mine ? ' room-message-own':'') + '"><small>' +
      (mine ? 'Вы' : teacherMode() ? 'Ученик' : 'Преподаватель') + '</small><p class="room-message-body">' + E(message.body) + '</p>' +
      (/\p{Script=Han}/u.test(message.body) ? chatLanguageControl() : '') + '</div>';
  }).join('');
}

function checkText(name, text, checked) {
  return '<label class="room-check"><input type="checkbox" name="' + name + '"' + (checked ? ' checked' : '') + '> ' + text + '</label>';
}

function roomPanel(blocks,index) {
  if (roomTab === 'plan') return '<h2>План урока</h2><ol class="room-plan">' + blocks.map((block,i) => {
    const title = E(block.type ?? 'Задание');
    const context = String(block.text ?? '').replace(/\s+/gu,' ').trim().slice(0,75);
    const style = i === index ? ' class="room-current" aria-current="step"' : '';
    const entry = '<span class="room-step">' + (i+1) + '</span><span><strong>' + title + '</strong>' +
      (context ? '<small>' + E(context) + '</small>' : '') + '</span>';
    return '<li' + style + '>' + '<button type="button" data-action="' + (teacherMode() ? 'room-jump-' : 'student-section-') + i + '"' +
      (i === index ? ' disabled' : '') + '>' + entry + '</button>' + '</li>';
  }).join('') + '</ol>';
  if (roomTab === 'chat') return '<h2>Чат урока</h2><div id="classroom-messages" class="room-messages" role="log" aria-label="Сообщения">' +
    roomChatList() + '</div><form data-submit="room-chat" class="room-chat-form">' +
    '<label>Сообщение<textarea name="body" maxlength="1500" rows="2" required>' + draftValue('chat') + '</textarea></label>' +
    '<button type="submit" class="primary">Отправить</button>' + chatLanguageControl() + '</form>';
  if (roomTab === 'board') return '<h2>Общая доска</h2><div id="classroom-board-text" class="room-board-note">' +
    E(roomState?.tools.board || 'Здесь появятся примеры и объяснения.') + '</div>' + (teacherMode() ?
    '<form data-submit="room-board" class="room-stack"><label>Текст на доске<textarea name="board" maxlength="4000" rows="5">' +
    draftValue('board',roomState?.tools.board || '') + '</textarea></label><button class="primary">Показать ученику</button></form>' +
    '<form data-submit="room-timer" class="room-timer-form"><label>Таймер (мин)<input name="minutes" type="number" min="1" max="30" value="2" required></label>' +
    '<button>Запустить</button>' + control('room-stop-timer','Сбросить') + '</form>' : '');
  const tools = roomState?.tools ?? blankTools;
  return '<h2>Слова урока</h2><div id="classroom-words">' + roomWords(roomState?.words || [],tools) + '</div>' +
    (teacherMode() ? '<form data-submit="room-word" class="room-stack">' +
      '<label>Иероглифы<input lang="zh" name="hanzi" maxlength="40" required value="' + attribute(roomState?.drafts.hanzi) + '"></label>' +
      '<label>Пиньинь<input name="pinyin" maxlength="120" value="' + attribute(roomState?.drafts.pinyin) + '"></label>' +
      '<label>Перевод<input name="translation" maxlength="240" value="' + attribute(roomState?.drafts.translation) + '"></label>' +
      '<button class="primary">Сохранить слово ученику</button></form><form data-submit="room-hints" class="room-stack">' +
      checkText('show_pinyin','Показывать пиньинь в уроке',tools.show_pinyin) +
      checkText('show_translation','Показывать перевод в уроке',tools.show_translation) +
      '<button>Применить подсказки</button></form>' : '');
}

function studentClassSection(room) {
  const count = room.lesson.blocks.length;
  return Math.max(0,Math.min(roomState?.studentSection ?? room.section ?? 0,count-1));
}

function classStudyNav(isHomework) {
  return '<nav class="class-study-nav" aria-label="Урок и домашнее задание">' +
    '<button type="button" data-action="student-lesson" aria-pressed="' + !isHomework + '">Урок</button>' +
    '<button type="button" data-action="student-homework" aria-pressed="' + isHomework + '">Домашнее задание</button></nav>';
}

function classHomeworkView() {
  const materials = roomState?.homework;
  return '<section class="class-stage class-homework" aria-label="Домашнее задание"><h2>Домашнее задание</h2><p>Материалы, назначенные тебе преподавателем.</p>' +
    (materials ? materialGallery(materials,false,true) : '<p role="status">Загружаю задания…</p>') +
    '<p>' + control('student-lesson','Вернуться к уроку') + '</p></section>';
}

function liveClassroomView(room) {
  const lesson = room.lesson;
  const blocks = Array.isArray(lesson.blocks) ? lesson.blocks : [];
  if (!blocks.length) return panel('Виртуальный класс','В уроке пока нет заданий.',control('leave','Выйти'));
  const student = !teacherMode() && !room.preview;
  const homework = student && roomState?.studentView === 'homework';
  const index = student ? studentClassSection(room) : Math.min(room.section,blocks.length-1);
  const block = blocks[index];
  studioDraft = lesson;
  const status = room.preview ? 'Предпросмотр преподавателя' : teacherMode() ? 'Ученик видит выбранное задание' : roomState?.studentSection == null ? 'Секция преподавателя' : 'Самостоятельный просмотр';
  const clock = roomClock();
  return '<div class="live-class' + (roomFocus ? ' class-focus' : '') + '">' +
    '<header class="class-header"><div><p class="class-kicker">Совместный урок · ' + E(lesson.level || 'Китайский') +
    '</p><h1>' + E(lesson.title) + '</h1><p class="class-progress">' + (index+1) + ' из ' + blocks.length + ' · ' + status +
    '</p></div><div class="class-header-controls"><time id="classroom-clock"' + (clock ? '' : ' hidden') + '>' + clock + '</time>' +
    control('room-focus',roomFocus ? 'Вернуть инструменты' : 'Фокус') +
    control(room.preview ? 'class-exit-preview' : teacherMode() ? 'end-room' : 'leave',room.preview ? 'К списку уроков' : teacherMode() ? 'Завершить класс' : 'Выйти') + '</div></header>' +
    (student ? classStudyNav(homework) : '') + (homework ? classHomeworkView() : '') +
    '<div class="class-grid"' + (homework ? ' hidden' : '') + '><section class="class-stage" aria-label="Текущее задание"><p class="stage-label">' +
    E(block.type ?? 'Задание') + '</p><p class="lesson-text" lang="zh">' + E(block.text ?? '') + '</p>' +
    studioExtraPreview(block,index) + '<div class="class-step-controls">' +
      (index > 0 ? control(student ? 'student-section-' + (index-1) : 'previous-section','← Назад') : '') +
      (index+1 < blocks.length ? control(student ? 'student-section-' + (index+1) : 'next-section','Далее →') : '') +
      (student && roomState?.studentSection != null ? control('student-follow','К секции преподавателя') : '') + '</div>' +
    '</section>' + ('<aside class="class-tools" aria-label="Инструменты"' + (roomFocus ? ' hidden' : '') + '><div class="class-tabs" role="group" aria-label="Раздел">' +
    (room.preview ? roomTabs.slice(0,1) : roomTabs).map(([key,label]) => '<button type="button" data-action="room-tab-' + key +
      '" aria-pressed="' + (roomTab===key) + '">' + label + '</button>').join('') +
    '</div><div class="class-tool-body">' + roomPanel(blocks,index) + '</div></aside>') + '</div></div>';
}

function updateRoomPanel(changed) {
  if (page !== 'Виртуальный класс' || !roomState || !classroom || roomState.id !== classroom.id) return;
  if (changed.tools && !teacherMode()) {
    for (const button of byId('main').querySelectorAll('[data-action="chat-language"][aria-expanded="true"]')) {
      button.setAttribute('aria-expanded','false');
      button.nextElementSibling.hidden = true;
    }
  }
  if (changed.messages && byId('classroom-messages')) {
    const log = byId('classroom-messages');
    log.innerHTML = roomChatList();
    log.scrollTop = log.scrollHeight;
  }
  if (changed.tools && byId('classroom-board-text')) {
    byId('classroom-board-text').textContent = roomState.tools.board || 'Здесь появятся примеры и объяснения.';
    const editor = byId('main').querySelector('[data-submit="room-board"] textarea');
    if (editor && roomState.drafts.board === undefined && document.activeElement !== editor) editor.value = roomState.tools.board;
  }
  if ((changed.tools || changed.words) && byId('classroom-words')) {
    byId('classroom-words').innerHTML = roomWords(roomState.words,roomState.tools);
    const hints = byId('main').querySelector('[data-submit="room-hints"]');
    if (hints && !hints.dataset.edited) {
      hints.elements.show_pinyin.checked = roomState.tools.show_pinyin;
      hints.elements.show_translation.checked = roomState.tools.show_translation;
    }
  }
  drawRoomClock();
}

async function syncRoomTools(id) {
  const state = roomState;
  if (state?.id !== id) return;
  const revision = (state.revision || 0) + 1;
  state.revision = revision;
  const filter = '?room_id=eq.' + encodeURIComponent(id);
  const [messages,tools,words] = await Promise.all([
    table('classroom_messages',filter + '&order=created_at.desc,id.desc&limit=100'),
    table('classroom_tools',filter),
    table('classroom_vocabulary',filter + '&order=created_at.asc&limit=200'),
  ]);
  if (roomState !== state || revision !== state.revision) return;
  const next = {messages:messages.reverse(),tools:tools[0] ?? {...blankTools},words};
  const changed = Object.fromEntries(Object.keys(next).map(key => [key,JSON.stringify(state[key])!==JSON.stringify(next[key])]));
  Object.assign(state,next,{loaded:true});
  updateRoomPanel(changed);
}

function saveRoomTools(id,changes) {
  return table('classroom_tools','?on_conflict=room_id','POST',{room_id:id,...changes},
    'resolution=merge-duplicates,return=representation,missing=default');
}

async function handleRoomForm(action, form) {
  if (!classroom || !roomState) return;
  const id = classroom.id, state = roomState;
  const fields = new FormData(form);
  const value = key => String(fields.get(key) || '').trim();
  const clear = action === 'room-chat' ? ['chat'] : action === 'room-word' ? ['hanzi','pinyin','translation'] : [];
  if (action === 'room-chat') {
    if (!value('body')) return;
    await table('classroom_messages','','POST',{room_id:id,body:value('body')});
  } else if (teacherMode()) {
    if (action === 'room-board') {
      await saveRoomTools(id,{board:value('board')});
      if (state.drafts.board?.trim() === value('board')) delete state.drafts.board;
    } else if (action === 'room-word') {
      if (!value('hanzi')) return;
      await table('classroom_vocabulary','?on_conflict=room_id,hanzi','POST',
        {room_id:id,hanzi:value('hanzi'),pinyin:value('pinyin'),translation:value('translation')},
        'resolution=merge-duplicates,return=representation');
    } else if (action === 'room-hints') {
      await saveRoomTools(id,{show_pinyin:fields.has('show_pinyin'),show_translation:fields.has('show_translation')});
      delete form.dataset.edited;
    } else if (action === 'room-timer') {
      const minutes = Number(value('minutes'));
      if (!Number.isInteger(minutes) || minutes<1 || minutes>30) return;
      await saveRoomTools(id,{timer_ends_at:new Date(Date.now()+minutes*60000).toISOString()});
    }
  }
  if (clear.length) {
    for (const key of clear) {
      const name = key === 'chat' ? 'body' : key;
      if (state.drafts[key]?.trim() !== value(name)) continue;
      delete state.drafts[key];
      form.elements.namedItem(name).value = '';
    }
  }
  if (roomState === state) await syncRoomTools(id);
}

function roomInput(event) {
  const input = event.target;
  const mode = input.form?.dataset.submit;
  if (mode === 'room-hints') input.form.dataset.edited = 'true';
  if (!roomState || !['room-chat','room-board','room-word'].includes(mode)) return;
  const key = input.name === 'body' ? 'chat' : input.name;
  roomState.drafts[key] = input.value;
  if (key !== 'hanzi') return;
  const match = vocabulary.find(word => word[0] === input.value.trim());
  if (!match) return;
  for (const [name,next] of [['pinyin',match[1]],['translation',match[2]]]) {
    const field = input.form.elements.namedItem(name);
    if (!field.value) field.value = roomState.drafts[name] = next;
  }
}

function toggleRoomFocus(button) {
  const root = button.closest('.live-class');
  if (!root) return;
  roomFocus = !roomFocus;
  root.classList.toggle('class-focus',roomFocus);
  root.querySelector('.class-tools').hidden = roomFocus;
  button.textContent = roomFocus ? 'Вернуть инструменты' : 'Фокус';
}

function selectRoomTab(key,button) {
  const room = classroom || rehearsal;
  if (!room || !roomTabs.some(([name]) => name === key) || (room.preview && key !== 'plan')) return;
  roomTab = key;
  const root = button.closest('.class-tools');
  for (const tab of root.querySelectorAll('.class-tabs button')) tab.setAttribute('aria-pressed',String(tab===button));
  const blocks = room.lesson.blocks;
  root.querySelector('.class-tool-body').innerHTML = roomPanel(blocks,Math.min(room.section,blocks.length-1));
  const log = byId('classroom-messages');
  if (log) log.scrollTop = log.scrollHeight;
}
