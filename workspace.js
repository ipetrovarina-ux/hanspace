'use strict';

const originalRender = render;
const originalSignOut = signOut;
const workspaceData = {};
let viewRequest = 0;
let classroom = null;
let liveChannel = null;
let liveClient = null;
let dictionaryQuery = '';
let cardsFlipped = false;
const sessionKey = 'hanspace-refresh-session';
const pageKey = 'hanspace-current-page';

function sessionState(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key,value);
  } catch { /* Private browsing may disable session storage. */ }
}

async function openWorkspace(data, restore = false) {
  token = data.access_token;
  const profiles = await table('profiles','?select=role&id=eq.' + encodeURIComponent(data.user.id));
  if (profiles.length !== 1 || !['teacher','student'].includes(profiles[0].role)) {
    throw Error('У аккаунта пока нет доступа. Ученик может войти с кодом преподавателя.');
  }
  role = profiles[0].role === 'teacher' ? 'Преподаватель' : 'Ученик';
  studioOwner = data.user.id;
  if (data.refresh_token) sessionState(sessionKey,data.refresh_token);
  const savedPage = sessionState(pageKey);
  if (restore && (['Обзор','Календарь','Библиотека','Виртуальный класс','Домашние задания','Мой словарь','Абонементы','Telegram'].includes(savedPage) ||
      (teacherMode() && ['Ученики','Финансы'].includes(savedPage)))) page = savedPage;
  byId('account').textContent = role;
  byId('login').hidden = true;
  byId('logout').hidden = false;
  byId('workspace').style.display = '';
  render();
}

async function restoreWorkspace() {
  const refreshToken = sessionState(sessionKey);
  if (!refreshToken || byId('recovery').hidden === false) return;
  const status = byId('loginStatus');
  const submit = byId('loginForm').querySelector('button');
  submit.disabled = true;
  status.textContent = 'Восстанавливаем сеанс…';
  try {
    const response = await fetch(API + '/auth/v1/token?grant_type=refresh_token',{
      method:'POST', headers:{apikey:KEY,'Content-Type':'application/json'},
      body:JSON.stringify({refresh_token:refreshToken}),
    });
    if (!response.ok) {
      if (response.status < 500) sessionState(sessionKey,null);
      throw Error('Не удалось восстановить сеанс. Войди снова.');
    }
    const data = await response.json();
    if (data.refresh_token) sessionState(sessionKey,data.refresh_token);
    await openWorkspace(data,true);
    status.textContent = '';
  } catch {
    token = null;
    status.textContent = 'Не удалось восстановить сеанс. Войди снова.';
  } finally { submit.disabled = false; }
}


const dateFormat = new Intl.DateTimeFormat('ru', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow',
});
const rubles = (amount, currency) => new Intl.NumberFormat('ru', {
  style: 'currency', currency,
}).format(amount);
const labelStatus = {
  planned: 'Запланирован', completed: 'Проведён',
  cancelled: 'Отменён', cancelled_charged: 'Отменён со списанием',
};
const signedHeaders = () => ({ apikey: KEY, Authorization: 'Bearer ' + token });
const teacherMode = () => role === 'Преподаватель';
const control = (action, label) => '<button type="button" data-action="' + action + '">' + label + '</button>';
const attribute = value => E(value ?? '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function requestData(path, options = {}) {
  if (!token) throw Error('Войди в HanSpace.');
  const response = await fetch(API + path, {
    ...options, headers: { ...signedHeaders(), ...options.headers },
  });
  if (!response.ok) {
    if (response.status === 401) throw Error('Сессия завершилась. Войди снова.');
    throw Error('Не удалось выполнить операцию. Проверь подключение или права доступа.');
  }
  return response;
}

async function table(name, query = '', method = 'GET', body, prefer = 'return=representation') {
  const response = await requestData('/rest/v1/' + name + query, {
    method, headers: { 'Content-Type': 'application/json', Prefer: prefer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.status === 204 ? [] : response.json();
}

function displayRate(student) {
  if (!student.currency || student.lesson_price == null) return '—';
  const unit = student.rate_unit === 'hour' ? 'час' :
    student.duration_minutes ? student.duration_minutes + ' мин' : 'урок';
  return E(rubles(student.lesson_price,student.currency) + ' / ' + unit);
}

function readableTable(headings, rows) {
  if (!rows.length) return '<p class="quiet">Пока нет записей.</p>';
  return '<div class="table-scroll"><table><thead><tr>' +
    headings.map(text => '<th scope="col">' + E(text) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row =>
      '<tr>' + row.map(value => '<td>' + value + '</td>').join('') + '</tr>'
    ).join('') + '</tbody></table></div>';
}

function peopleOptions() {
  return workspaceData.people.map(s => '<option value="' + attribute(s.id) + '">' + E(s.display_name) + '</option>').join('');
}

function accountOptions() {
  return workspaceData.people.filter(s => s.account_id).map(s =>
    '<option value="' + attribute(s.account_id) + '">' + E(s.display_name) + '</option>').join('');
}

function panel(title, text, body) {
  return '<header class="workspace-heading"><h1>' + E(title) + '</h1><p>' +
    E(text) + '</p></header>' + body;
}

async function people() {
  workspaceData.people = await table('student_records', '?select=*&order=display_name');
  return Object.fromEntries(workspaceData.people.map(s => [s.id, s.display_name]));
}

function refresh() {
  render();
}

async function workspacePage(current) {
  const teacher = teacherMode();
  if (current === 'Обзор') {
    await people();
    const upcoming = await table('lesson_records', '?select=starts_at&status=eq.planned&starts_at=gte.' +
      encodeURIComponent(new Date().toISOString()) + '&order=starts_at&limit=1');
    const links = teacher
      ? [['Ученики','◎'],['Календарь','▦'],['Библиотека','▤'],['Конструктор','✎']]
      : [['Календарь','▦'],['Виртуальный класс','◉'],['Домашние задания','✓'],['Мой словарь','文']];
    return '<div class="workspace-hero"><div><p>' + (teacher ? 'Кабинет преподавателя' : 'Кабинет ученика') +
      '</p><h1>你好！ Добро пожаловать</h1><p>' +
      (upcoming.length ? 'Следующий урок — ' + E(dateFormat.format(new Date(upcoming[0].starts_at))) + ' по Москве' : 'Ближайших уроков пока нет.') +
      '</p>' + control('calendar','Открыть расписание') +
      '</div><span lang="zh" aria-hidden="true">学</span></div><div class="workspace-links">' +
      links.map(([title, icon], index) => '<button type="button" data-go="' + title +
        '"><span aria-hidden="true">' + icon + '</span>' + E(title === 'Конструктор' ? 'Мастерская уроков' : title) + '</button>').join('') +
      '</div>';
  }
  if (current === 'Ученики' && teacher) {
    const [, pairs] = await Promise.all([people(),table('pair_records')]);
    return panel(current, 'Карточки учеников и приглашения в HanSpace.', card('Мои ученики',
      readableTable(['Имя','Уровень','Ставка','Доступ'], workspaceData.people.map((s, i) => [
        E(s.display_name), E(s.level || '—'), displayRate(s),
        s.account_id ? 'Подключён' : control('invite-' + i, 'Код приглашения'),
      ] )) + '<p role="status" id="invite-result"></p>') +
      card('Парные занятия', readableTable(['Название','Расписание','Участников'], pairs.map(pair =>
        [E(pair.display_name),E(pair.regular_schedule || '—'),E(pair.member_count)]))));
  }
  if (current === 'Календарь') {
    const [names, lessons] = await Promise.all([people(), table('lesson_records', '?select=*&order=starts_at.desc')]);
    const form = teacher ? card('Добавить урок', '<form data-submit="lesson" class="workspace-form">' +
      '<label>Ученик<select name="student_id" required>' + peopleOptions() + '</select></label>' +
      '<label>Начало по Москве<input name="starts_at" type="datetime-local" required></label>' +
      '<label>Минуты<input name="duration_minutes" type="number" min="1" max="360" value="60" required></label>' +
      '<button class="primary">Сохранить урок</button></form>') : '';
    const today = new Date().toISOString();
    const upcoming = lessons.filter(l => l.starts_at >= today).sort((a,b) => a.starts_at.localeCompare(b.starts_at));
    const history = lessons.filter(l => l.starts_at < today);
    const schedule = list => readableTable(['Начало по Москве','Ученик','Минуты','Статус'], list.map(l => [
      E(dateFormat.format(new Date(l.starts_at))), E(names[l.student_id] || '—'), E(l.duration_minutes ?? '—'),
      teacher ? '<select aria-label="Статус урока" data-lesson="' + attribute(l.id) + '">' +
        Object.entries(labelStatus).map(([status,label]) => '<option value="' + status + '"' +
          (l.status === status ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' :
        E(labelStatus[l.status] || '—'),
    ]));
    const rules = Object.entries(names).flatMap(([id,name]) => {
      const student = workspaceData.people.find(s => s.id === id);
      return (Array.isArray(student.regular_schedule) ? student.regular_schedule : []).map(slot =>
        [E(name), E(slot.day), E(slot.time), E(slot.duration_minutes)]);
    });
    return panel(current,'Расписание и история занятий.',form + card('Ближайшие уроки',schedule(upcoming)) +
      card('Постоянное расписание',readableTable(['Ученик','День','Время','Минуты'],rules)) +
      '<details class="card"><summary>История занятий (' + history.length + ')</summary>' + schedule(history) + '</details>');
  }
  if (current === 'Финансы' && teacher) {
    const [names, payments] = await Promise.all([people(), table('payment_records','?select=*&order=paid_on.desc')]);
    const total = payments.filter(p => !p.source_note?.includes(' · credit · ')).reduce((groups, p) => {
      (groups[p.currency] ??= []).push(p);
      return groups;
    }, {});
    return panel(current,'Учёт поступлений, полученных вне HanSpace.',
      card('Получено', Object.entries(total).map(([currency, rows]) => '<p>' +
        E(rubles(rows.reduce((sum,p) => sum + Number(p.amount), 0), currency)) + '</p>').join('') || '<p>Нет поступлений.</p>') +
      card('Записать оплату', '<form data-submit="payment" class="workspace-form">' +
        '<label>Ученик<select name="student_id" required>' + peopleOptions() + '</select></label>' +
        '<label>Сумма<input type="number" name="amount" min="0.01" step="0.01" required></label>' +
        '<label>Валюта<select name="currency"><option>RUB</option><option>CNY</option></select></label>' +
        '<label>Дата<input name="paid_on" type="date" required></label><button class="primary">Записать</button></form>') +
      card('Журнал оплат', readableTable(['Дата','Ученик','Сумма','Примечание'], payments.map(p =>
        [E(p.paid_on), E(names[p.student_id] || '—'), E(rubles(p.amount,p.currency)), E(p.source_note || '—')]))));
  }
  if (current === 'Абонементы') {
    const [names, subscriptions] = await Promise.all([people(), table('subscription_records')]);
    const form = teacher ? card('Новый абонемент','<form data-submit="subscription" class="workspace-form">' +
      '<label>Ученик<select name="student_id" required>' + peopleOptions() + '</select></label>' +
      '<label>Уроков<input name="total_lessons" type="number" min="1" required></label>' +
      '<label>Сумма<input name="amount" type="number" min="0" step="0.01"></label>' +
      '<label>Валюта<select name="currency"><option>RUB</option><option>CNY</option></select></label>' +
      '<button class="primary">Добавить</button></form>') : '';
    return panel(current,'Количество занятий и остатки.', form + card('Абонементы', readableTable([
      'Ученик','Всего','Использовано','Осталось','Стоимость','Статус',
    ], subscriptions.map(s => [E(names[s.student_id] || '—'), E(s.total_lessons), E(s.used_lessons ?? '—'),
      E(s.used_lessons == null ? '—' : s.total_lessons - s.used_lessons),
      s.amount != null && s.currency ? E(rubles(s.amount,s.currency)) : '—', E(s.source_note || '—')]))));
  }
  if (current === 'Библиотека' || current === 'Домашние задания') {
    await people();
    const homework = current === 'Домашние задания';
    const materials = await table('learning_materials', '?select=*&order=created_at.desc' + (homework ? '&kind=eq.homework' : ''));
    workspaceData.materials = materials;
    const kinds = { presentation:'Презентация', homework:'Домашнее задание', textbook:'Учебник', audio:'Аудио' };
    const form = teacher ? card('Добавить файл', '<form class="workspace-form" data-submit="material">' +
      '<label>Название<input name="title" maxlength="255" required></label><label>Тип<select name="kind">' +
      Object.entries(kinds).filter(([key]) => !homework || key === 'homework').map(([key, value]) =>
        '<option value="' + key + '">' + value + '</option>').join('') + '</select></label>' +
      '<label>Доступ<select name="student_account_id"><option value="">Только преподаватель</option>' + accountOptions() +
      '</select></label><label>Файл<input type="file" name="file" accept=".pdf,.pptx,.ogg,.mp3,.m4a" required></label>' +
      '<button class="primary">Сохранить файл</button></form>') : '';
    return (homework ? panel(current,'Назначенные материалы для самостоятельной работы.','') :
      teacher ? libraryView(true) : panel(current,'Твои учебные материалы.','')) + form +
      card('Файлы', readableTable(['Название','Тип','Действие'], materials.map((m,i) =>
        [E(m.title), E(kinds[m.kind]), control('download-' + i, 'Скачать') +
          (teacher && canAttach(m) ? control('attach-' + i, 'Добавить в урок') : '')])));
  }
  if (current === 'Виртуальный класс') {
    if (classroom) return classroomView();
    if (teacher) await Promise.all([people(),cloudLessons()]);
    const eligibleAccounts = teacher ? accountOptions() : '';
    const rooms = await table('classroom_sessions','?select=id,created_at,student_account_id&active=eq.true&order=created_at.desc');
    workspaceData.rooms = rooms;
    return panel(current,'Вместе открывайте урок и переходите между заданиями.', (teacher && studioDraft?.blocks?.length ?
      card('Открыть совместный урок', eligibleAccounts ? '<form data-submit="classroom" class="workspace-form"><label>Ученик<select name="student_account_id" required>' +
        eligibleAccounts + '</select></label><button class="primary">Начать: ' + E(studioDraft.title) + '</button></form>' :
        '<p>Чтобы начать, пригласи ученика в HanSpace.</p>' + control('class-invitations','Открыть список учеников')) : '') +
      card('Открытые классы', rooms.length ? rooms.map((room,i) => '<p>' + E(dateFormat.format(new Date(room.created_at))) +
        ' ' + control('room-' + i, 'Войти') + '</p>').join('') : '<p>Открытых классов пока нет.</p>') +
      (teacher && studioDraft?.blocks?.length ? studioClassView() : ''));
  }
  if (current === 'Telegram') return panel(current,'Напоминания о занятиях.',
    card('Telegram', teacher ? '<p>Уведомления подключаются учениками по коду. Запуск бота требует настройки BotFather.</p>' :
      control('telegram-code','Получить код подключения') + '<p id="telegram-code" role="status"></p>'));
  return null;
}

const vocabulary = [
  ['你好','nǐ hǎo','здравствуйте','HSK 1'],['学习','xuéxí','учиться','HSK 1'],
  ['中文','zhōngwén','китайский язык','HSK 1'],['老师','lǎoshī','преподаватель','HSK 1'],
  ['学生','xuésheng','ученик','HSK 1'],['认识','rènshi','знакомиться','HSK 1'],
  ['帮助','bāngzhù','помогать','HSK 2'],['准备','zhǔnbèi','готовиться','HSK 2'],
  ['练习','liànxí','упражняться','HSK 3'],['提高','tígāo','повышать','HSK 3'],
  ['网购','wǎnggòu','покупки в интернете','HSK 4'],['快递员','kuàidìyuán','курьер','HSK 4'],
  ['安排','ānpái','организовывать','HSK 4'],['坚持','jiānchí','упорно продолжать','HSK 4'],
  ['选择','xuǎnzé','выбирать','HSK 4'],['积累','jīlěi','накапливать','HSK 5'],
];
let cardIndex = 0;
function dictionary() {
  const needle = dictionaryQuery.trim().toLocaleLowerCase('ru').normalize('NFD').replace(/\p{M}/gu,'');
  const current = vocabulary[cardIndex];
  const filtered = vocabulary.filter(row => row.some(cell =>
    cell.toLocaleLowerCase('ru').normalize('NFD').replace(/\p{M}/gu,'').includes(needle)));
  return panel('Китайский словарь','Ищи по иероглифам, пиньиню, переводу или уровню.',card('Поиск',
    '<label>Слово<input type="search" id="dictionary-search" value="' + attribute(dictionaryQuery) + '"></label>' +
    '<div id="dictionary-results">' + readableTable(['Китайский','Пиньинь','Перевод','Уровень'],filtered.map(row =>
      ['<span lang="zh">' + E(row[0]) + '</span> ' + control('word-' + vocabulary.indexOf(row),'Озвучить'), ...row.slice(1).map(E)])) +
    '</div>') + card('Карточки', '<div class="flashcard"><strong lang="zh">' + E(current[0]) + '</strong>' +
    (cardsFlipped ? '<p>' + E(current[1]) + ' · ' + E(current[2]) + '</p>' : '') +
    control('flip','Показать / скрыть ответ') + control('word-' + cardIndex,'Озвучить') + control('next-card','Следующее слово') +
    '</div>'));
}

async function cloudLessons() {
  workspaceData.authored = await table('authored_lessons','?select=id,title,level,blocks');
}
const localStudioRead = studioRead;
studioRead = function () {
  const combined = new Map(localStudioRead().map(record => [record.id, record]));
  for (const record of workspaceData.authored || []) combined.set(record.id, record);
  return [...combined.values()];
};
studioSave = async function () {
  if (!token || !teacherMode() || !studioDraft) return;
  try {
    const { id, title, level, blocks } = studioDraft;
    const [saved] = await table('authored_lessons','?on_conflict=id','POST',
      {id,teacher_id:studioOwner,title,level,blocks},'resolution=merge-duplicates,return=representation');
    if (!saved) throw Error('Урок не сохранён.');
    await cloudLessons();
    render();
    workspaceStatus('Урок сохранён.');
  } catch (error) { workspaceStatus(error.message); }
};

function canAttach(material) {
  return material && ['presentation','textbook'].includes(material.kind);
}

function materialBlock(material) {
  return {type:'Материал',text:material.title,material_id:material.id,answer:'',options:''};
}

function lessonPicker() {
  return card('Добавить из библиотеки','<form class="workspace-form" data-submit="attach">' +
    '<label>Презентация или PDF<select name="material_id" required><option value="">Выбери файл</option>' +
    (workspaceData.lessonMaterials || []).map(m => '<option value="' + attribute(m.id) + '">' + E(m.title) + '</option>').join('') +
    '</select></label><button type="submit">Добавить в урок</button></form>');
}

const originalExtraPreview = studioExtraPreview;
studioExtraPreview = function (block,index) {
  return block.type === 'Материал' && /^[a-f0-9-]{36}$/i.test(block.material_id || '') ?
    control('material-file-' + block.material_id,'Открыть файл') + '<div class="material-preview"></div>' :
    originalExtraPreview(block,index);
};

async function openMaterial(material, preview) {
  if (!material) throw Error('Файл недоступен.');
  const extension = material.object_path.split('.').at(-1);
  const path = material.object_path.split('/').map(encodeURIComponent).join('/');
  const response = await requestData('/storage/v1/object/authenticated/hanspace-materials/' + path,{cache:'no-store'});
  const url = URL.createObjectURL(await response.blob());
  if (preview && extension === 'pdf') {
    const frame = document.createElement('iframe');
    frame.title = 'Просмотр PDF';
    frame.className = 'lesson-pdf';
    frame.src = url;
    const link = document.createElement('a');
    link.href = url;
    link.download = material.title + '.pdf';
    link.textContent = 'Скачать PDF';
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    preview.dataset.objectUrl = url;
    preview.replaceChildren(link,frame);
    return;
  }
  const link = document.createElement('a');
  link.href = url;
  link.download = material.title + '.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),15000);
}

function classroomView() {
  const lesson = classroom.lesson;
  const index = Math.min(classroom.section, lesson.blocks.length - 1);
  const block = lesson.blocks[index];
  if (!block) return panel('Виртуальный класс','В уроке пока нет заданий.',control('leave','Выйти'));
  studioDraft = lesson;
  return panel(lesson.title, 'Задание ' + (index + 1) + ' из ' + lesson.blocks.length,
    card(E(block.type),'<p class="lesson-text">' + E(block.text ?? '') + '</p>' + studioExtraPreview(block,index)) +
    '<div class="studio-actions">' + (teacherMode() ?
      (index > 0 ? control('previous-section','Назад') : '') +
      (index + 1 < lesson.blocks.length ? control('next-section','Дальше') : '') +
      control('end-room','Завершить класс') : control('leave','Выйти')) + '</div>');
}

async function disconnectRoom() {
  const previous = liveChannel;
  liveChannel = null;
  if (previous && liveClient) await liveClient.removeChannel(previous);
}

async function enterRoom(id) {
  await disconnectRoom();
  const [room] = await table('classroom_sessions','?id=eq.' + encodeURIComponent(id));
  if (!room?.active) throw Error('Класс уже завершён.');
  classroom = room;
  refresh();
  // Polling keeps the classroom usable when a network blocks WebSockets.
  let refreshRoom = async () => {
    if (!token || classroom?.id !== id) return;
    const [latest] = await table('classroom_sessions','?id=eq.' + encodeURIComponent(id));
    if (classroom?.id !== id) return;
    if (!latest?.active || latest.section !== classroom.section) {
      classroom = latest?.active ? latest : null;
      if (page === 'Виртуальный класс') refresh();
    }
  };
  clearInterval(workspaceData.roomPoll);
  workspaceData.roomPoll = setInterval(() => refreshRoom().catch(() => {}), 4000);
  if (!window.supabase) return;
  liveClient ??= window.supabase.createClient(API, KEY, {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
  });
  await liveClient.realtime.setAuth(token);
  liveChannel = liveClient.channel('classroom-' + id)
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'classroom_sessions',filter:'id=eq.' + id},
      () => refreshRoom().catch(() => {})).subscribe();
}

function workspaceStatus(message) {
  let element = byId('workspace-status');
  if (!element) {
    element = document.createElement('p'); element.id = 'workspace-status';
    element.setAttribute('role','status'); byId('main').prepend(element);
  }
  element.textContent = message;
}

render = function () {
  if (!token) return originalRender();
  const current = page, request = ++viewRequest;
  sessionState(pageKey,current);
  for (const preview of byId('main').querySelectorAll('[data-object-url]')) {
    URL.revokeObjectURL(preview.dataset.objectUrl);
  }
  originalRender();
  if (!teacherMode() && !byId('nav').querySelector('[data-library]')) {
    const library = document.createElement('button');
    library.textContent = '▤　Библиотека'; library.dataset.library = '1';
    library.classList.toggle('active', current === 'Библиотека');
    library.onclick = () => go('Библиотека'); byId('nav').append(library);
  }
  if (current === 'Мой словарь') { byId('main').innerHTML = dictionary(); return; }
  if (current === 'Конструктор') {
    if (teacherMode() && studioDraft?.blocks?.length) {
      byId('main').querySelector('.studio-actions')?.insertAdjacentHTML('beforeend',control('open-class','Открыть в виртуальном классе'));
    }
    if (teacherMode() && !studioPreview) {
      table('learning_materials','?select=id,title,kind&kind=in.(presentation,textbook)&order=title')
        .then(materials => {
          if (request !== viewRequest) return;
          workspaceData.lessonMaterials = materials;
          byId('main').insertAdjacentHTML('beforeend',lessonPicker());
        }).catch(error => { if (request === viewRequest) workspaceStatus(error.message); });
    }
    return;
  }
  byId('main').innerHTML = '<p role="status" class="quiet">Загружаем…</p>';
  (async () => {
    if (current === 'Библиотека' && teacherMode()) await cloudLessons();
    const html = await workspacePage(current);
    if (request === viewRequest && token && html !== null) byId('main').innerHTML = html;
  })().catch(error => {
    if (request === viewRequest && token) {
      byId('main').innerHTML = card('Ошибка загрузки','<p>' + E(error.message) + '</p>' + control('retry','Повторить'));
    }
  });
};

signOut = async function () {
  sessionState(sessionKey,null);
  sessionState(pageKey,null);
  for (const preview of byId('main').querySelectorAll('[data-object-url]')) URL.revokeObjectURL(preview.dataset.objectUrl);
  viewRequest++; classroom = null;
  clearInterval(workspaceData.roomPoll);
  for (const key of Object.keys(workspaceData)) delete workspaceData[key];
  const pending = disconnectRoom();
  await originalSignOut();
  await pending;
};

byId('main').addEventListener('input', event => {
  if (event.target.id !== 'dictionary-search') return;
  dictionaryQuery = event.target.value;
  const rendered = document.createElement('div');
  rendered.innerHTML = dictionary();
  byId('dictionary-results').replaceChildren(...rendered.querySelector('#dictionary-results').childNodes);
});

byId('main').addEventListener('change', async event => {
  if (!event.target.dataset.lesson || !teacherMode()) return;
  try {
    await table('lesson_records','?id=eq.' + encodeURIComponent(event.target.dataset.lesson),'PATCH',{status:event.target.value});
    workspaceStatus('Статус сохранён.');
  } catch (error) { workspaceStatus(error.message); }
});

byId('main').addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.go) { go(button.dataset.go); return; }
  const action = button.dataset.action;
  if (!action) return;
  button.disabled = true;
  try {
    if (action === 'calendar') go('Календарь');
    else if (action === 'retry') refresh();
    else if (action === 'open-class') go('Виртуальный класс');
    else if (action === 'class-invitations') go('Ученики');
    else if (action === 'telegram-code') {
      const code = await table('rpc/get_telegram_code','','POST',{});
      byId('telegram-code').textContent = 'Отправь боту HanSpace команду /start ' + code + ' в течение 20 минут.';
    }
    else if (action.startsWith('invite-')) {
      const student = workspaceData.people[Number(action.slice(7))];
      const code = await table('rpc/create_student_invite','','POST',{record_id:student.id});
      byId('invite-result').textContent = 'Код для ученика, действует 7 дней: ' + code;
    } else if (action.startsWith('download-')) {
      await openMaterial(workspaceData.materials[Number(action.slice(9))]);
    } else if (action.startsWith('attach-') && teacherMode()) {
      const material = workspaceData.materials[Number(action.slice(7))];
      if (!canAttach(material)) return;
      if (!studioDraft || studioDraft === classroom?.lesson) studioDraft = {id:crypto.randomUUID(),title:material.title,level:'HSK 1',blocks:[]};
      studioDraft.blocks.push(materialBlock(material));
      studioPreview = false;
      go('Конструктор');
    } else if (action.startsWith('material-file-')) {
      const [material] = await table('learning_materials','?select=title,object_path&id=eq.' + encodeURIComponent(action.slice(14)));
      await openMaterial(material,button.nextElementSibling);
    } else if (action.startsWith('room-')) await enterRoom(workspaceData.rooms[Number(action.slice(5))].id);
    else if (action === 'leave') { classroom = null; clearInterval(workspaceData.roomPoll); await disconnectRoom(); refresh(); }
    else if (['end-room','previous-section','next-section'].includes(action) && classroom && teacherMode()) {
      const changes = action === 'end-room' ? {active:false} : {section: classroom.section + (action==='next-section' ? 1 : -1)};
      const [room] = await table('classroom_sessions','?id=eq.' + classroom.id,'PATCH',changes);
      classroom = room?.active ? room : null;
      if (!classroom) { clearInterval(workspaceData.roomPoll); await disconnectRoom(); }
      refresh();
    } else if (action.startsWith('word-')) speakChinese(vocabulary[Number(action.slice(5))][0]);
    else if (action === 'flip' || action === 'next-card') {
      if (action === 'next-card') { cardIndex = (cardIndex + 1) % vocabulary.length; cardsFlipped=false; }
      else cardsFlipped = !cardsFlipped;
      byId('main').innerHTML = dictionary();
    }
  } catch (error) { workspaceStatus(error.message); }
  finally { button.disabled = false; }
});

byId('main').addEventListener('submit', async event => {
  const form = event.target;
  const action = form.dataset.submit;
  if (!action || !teacherMode()) return;
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  const values = Object.fromEntries(new FormData(form));
  const teacher_id = studioOwner;
  try {
    if (action === 'attach') {
      const material = workspaceData.lessonMaterials.find(m => m.id === values.material_id);
      if (!material || !studioDraft) return;
      studioDraft.blocks.push(materialBlock(material));
      refresh();
    }
    if (action === 'payment') await table('payment_records','','POST',{...values,teacher_id,amount:Number(values.amount)});
    if (action === 'subscription') await table('subscription_records','','POST',{
      ...values,teacher_id,amount:values.amount ? Number(values.amount) : null,total_lessons:Number(values.total_lessons),used_lessons:0,
    });
    if (action === 'lesson') await table('lesson_records','','POST',{
      ...values,teacher_id,starts_at:new Date(values.starts_at + '+03:00').toISOString(),status:'planned',duration_minutes:Number(values.duration_minutes),
    });
    if (action === 'material') {
      const {file,title,kind,student_account_id} = values;
      const extension = file.name.split('.').pop()?.toLowerCase();
      const types = {pdf:'application/pdf',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',ogg:'audio/ogg',mp3:'audio/mpeg',m4a:'audio/mp4'};
      if (!types[extension] || !file.size || file.size > 26214400) throw Error('Выбери PDF, PPTX или аудио до 25 МБ.');
      const object_path = teacher_id + '/' + crypto.randomUUID() + '.' + extension;
      const url = '/storage/v1/object/hanspace-materials/' + object_path;
      await requestData(url,{method:'POST',headers:{'Content-Type':types[extension]},body:file});
      try { await table('learning_materials','','POST',{teacher_id,title,kind,student_account_id:student_account_id || null,object_path}); }
      catch (error) { await requestData(url,{method:'DELETE'}).catch(() => {}); throw error; }
    }
    if (action === 'classroom') {
      const [room] = await table('classroom_sessions','','POST',{teacher_id,student_account_id:values.student_account_id,lesson:studioDraft});
      await enterRoom(room.id); return;
    }
    refresh();
  } catch (error) { workspaceStatus(error.message); }
  finally { button.disabled = false; }
});

byId('register').addEventListener('click', async event => {
  const email = byId('email'), password = byId('password'), invite = byId('inviteCode');
  const status = byId('loginStatus');
  if (!email.value || !email.reportValidity() || password.value.length < 8 ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invite.value.trim())) {
    status.textContent = 'Введи email, пароль от 8 символов и код приглашения.';
    return;
  }
  event.target.disabled = true;
  try {
    const response = await fetch(API + '/auth/v1/signup?redirect_to=' + encodeURIComponent(redirect), {
      method:'POST', headers:{apikey:KEY,'Content-Type':'application/json'},
      body:JSON.stringify({email:email.value.trim(),password:password.value}),
    });
    if (!response.ok) throw Error('Не удалось создать аккаунт. Проверь данные или попробуй позже.');
    status.textContent = 'Если пришло письмо, подтверди адрес. Затем войди с тем же кодом приглашения.';
  } catch (error) { status.textContent = error.message; }
  finally { event.target.disabled = false; }
});

restoreWorkspace();
