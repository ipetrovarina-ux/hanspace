'use strict';

const originalRender = render;
const originalSignOut = signOut;
const workspaceData = {};
let viewRequest = 0;
let classroom = null;
let selectedClassId = null;
let rehearsal = null;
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
  if (!teacherMode()) page = 'Классы';
  if (restore && (['Обзор','Классы','Календарь','Библиотека','Виртуальный класс','Домашние задания','Мой словарь','Абонементы','Telegram'].includes(savedPage) ||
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

const materialKinds = {presentation:'Презентации',homework:'Домашние задания',textbook:'Учебные материалы',audio:'Аудио'};
const shortcut = (label,target) => '<button type="button" data-go="' + target + '">' + E(label) + '</button>';

async function dashboard(teacher) {
  const [names, upcoming, rooms, homework, words] = await Promise.all([
    people(),
    table('lesson_records','?select=starts_at,student_id&status=eq.planned&starts_at=gte.' +
      encodeURIComponent(new Date().toISOString()) + '&order=starts_at&limit=1'),
    table('classroom_sessions','?select=id&active=eq.true&limit=1'),
    teacher ? [] : table('learning_materials','?select=title&kind=eq.homework&order=created_at.desc&limit=1'),
    teacher ? [] : table('classroom_vocabulary','?select=hanzi&order=created_at.desc&limit=4'),
  ]);
  const next = upcoming[0];
  const headline = rooms.length ? 'Класс открыт' : next && teacher ? (names[next.student_id] || 'Ближайший урок') : 'Ближайший урок';
  const detail = next ? dateFormat.format(new Date(next.starts_at)) + ' по Москве' : rooms.length ? 'Можно присоединиться к занятию.' : 'Запланированных уроков пока нет.';
  const links = teacher ? [
    ['Библиотека','Презентации, учебники и PDF','Библиотека'],
    ['Создание уроков','Собери урок из заданий и материалов','Конструктор'],
    ['Ученики','Карточки, ставки и приглашения','Ученики'],
  ] : [
    ['Домашнее задание',homework[0]?.title || 'Назначенных заданий пока нет','Домашние задания'],
    ['Слова с уроков',words.map(word=>word.hanzi).join(' · ') || 'Слова появятся после урока','Мой словарь'],
    ['Материалы','Файлы от преподавателя','Библиотека'],
  ];
  return '<header class="workspace-heading"><h1>' + (teacher ? 'Кабинет преподавателя' : 'Мой кабинет') +
    '</h1></header><div class="han-dashboard"><section class="han-next"><div><p>Расписание</p><h2>' + E(headline) +
    '</h2><p>' + E(detail) + '</p>' + (teacher ? (rooms.length ? shortcut('Войти в класс','Виртуальный класс') : shortcut('Открыть расписание','Календарь')) : shortcut('Открыть класс','Виртуальный класс')) +
    '</div><span lang="zh" aria-hidden="true">学</span></section><div class="han-quick">' +
    links.map(([title,detail,target])=>'<section><h2>' + E(title) + '</h2><p>' + E(detail) +
      '</p>' + shortcut('Открыть: ' + title,target) + '</section>').join('') + '</div></div>';
}

function materialGallery(items,teacher,homework) {
  if (!items.length) return '<p class="quiet">В этом разделе пока нет файлов.</p>';
  const types = Object.keys(materialKinds).filter(kind => items.some(item => item.kind === kind));
  return '<div class="material-gallery">' + (homework ? '' : '<label>Тип материала<select data-material-kind>' +
    '<option value="">Все материалы</option>' + types.map(kind=>'<option value="' + kind + '">' + materialKinds[kind] + '</option>').join('') +
    '</select></label>') + '<div class="material-cards">' + items.map((m,i)=>{
      const ext = (m.object_path || '').split('.').pop().toLowerCase();
      return '<article data-kind="' + attribute(m.kind) + '"><div class="material-cover"><span>' +
        E(ext.toUpperCase()) + '</span><small>' + E(materialKinds[m.kind] || 'Материалы') +
        '</small></div><h3>' + E(m.title) + '</h3><div class="material-actions">' +
        (ext === 'pdf' ? control('preview-file-' + i,'Посмотреть PDF') : '') +
        control('download-' + i,'Скачать') + (teacher && canAttach(m) ? control('attach-' + i,'Добавить в урок') : '') +
        '</div><div class="material-preview"></div></article>';
    }).join('') + '</div></div>';
}

const classPostLabels = {lesson:'Уроки',homework:'Домашние задания',project:'Проекты'};

async function permanentClasses(teacher) {
  await people();
  const records = workspaceData.people;
  if (!teacher && records.length === 1) selectedClassId = records[0].id;
  const record = records.find(item => item.id === selectedClassId);
  if (!record) {
    return panel('Мои классы','У каждого ученика свой класс с уроками, домашними заданиями и проектами.',
      records.length ? '<div class="class-hub-grid">' + records.map((item,i) =>
        '<section class="class-hub-card"><h2>' + E(item.display_name) + '</h2><p>' +
        E(item.level || 'Индивидуальный класс') + ' · ' + (item.account_id ? 'Подключён' : 'Ожидает подключения') +
        '</p>' + control('permanent-class-' + i,'Открыть класс') + '</section>').join('') + '</div>'
      : '<p class="quiet">Класс появится после входа по приглашению преподавателя.</p>');
  }
  const posts = await table('class_posts','?select=kind,title,body&student_record_id=eq.' +
    encodeURIComponent(record.id) + '&order=created_at.desc,id.desc');
  const form = teacher ? '<details class="card"><summary>Закрепить задание или материал</summary><form data-submit="class-post" class="workspace-form">' +
    '<label>Раздел<select name="kind"><option value="lesson">Урок</option><option value="homework">Домашнее задание</option><option value="project">Проект</option></select></label>' +
    '<label>Название<input name="title" maxlength="120" required></label><label>Содержание<textarea name="body" maxlength="6000" rows="4" required></textarea></label>' +
    '<button class="primary">Закрепить</button></form></details>' : '';
  const roomLink = record.account_id ?
    shortcut(teacher ? 'Подготовить совместный урок' : 'Открыть виртуальный урок','Виртуальный класс') :
    teacher ? control('invite-' + records.indexOf(record),'Получить код приглашения') : '';
  const sections = Object.entries(classPostLabels).map(([key,label]) => {
    const items = posts.filter(post => post.kind === key);
    return card(label,items.length ? items.map(post => '<details class="package-card"><summary><strong>' +
      E(post.title) + '</strong></summary><p>' + E(post.body).replace(/\n/g,'<br>') + '</p></details>').join('') :
      '<p class="quiet">В этом разделе пока ничего не закреплено.</p>');
  }).join('');
  return panel(teacher ? 'Класс · ' + record.display_name : 'Мой класс',
    record.level ? 'Индивидуальный класс · ' + record.level : 'Индивидуальный класс',
    '<div class="class-hub-actions">' + (teacher || records.length > 1 ? control('permanent-classes','Все классы') : '') +
    roomLink + (teacher ? '' : shortcut('Файлы домашней работы','Домашние задания')) +
    '</div><p role="status" id="invite-result"></p>' + form + sections);
}

async function workspacePage(current) {
  const teacher = teacherMode();
  if (current === 'Обзор') return dashboard(teacher);
  if (current === 'Классы') return permanentClasses(teacher);
  if (current === 'Ученики' && teacher) {
    const [, pairs] = await Promise.all([people(),table('pair_records')]);
    const active = workspaceData.people.find(student=>student.id===selectedStudent);
    if (active) return studentFinanceView(active);
    return panel(current, 'Карточки учеников и приглашения в HanSpace.', card('Мои ученики',
      readableTable(['Имя','Уровень','Ставка','Доступ'], workspaceData.people.map((s, i) => [
        control('student-card-' + i,E(s.display_name)), E(s.level || '—'), displayRate(s),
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
  if (current === 'Финансы' && teacher) return financesView();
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
    ], subscriptions.map(s => [teacher ? control('student-card-' + workspaceData.people.findIndex(person=>person.id===s.student_id),E(names[s.student_id] || '—')) :
      E(names[s.student_id] || '—'), E(s.total_lessons), E(s.used_lessons ?? '—'),
      E(s.used_lessons == null ? '—' : s.total_lessons - s.used_lessons),
      s.amount != null && s.currency ? E(rubles(s.amount,s.currency)) : '—', E(s.source_note || '—')]))));
  }
  if (current === 'Библиотека' || current === 'Домашние задания') {
    await people();
    const homework = current === 'Домашние задания';
    const materials = await table('learning_materials', '?select=*&order=created_at.desc' + (homework ? '&kind=eq.homework' : ''));
    workspaceData.materials = materials;
    return (homework ? panel(current,'Назначенные материалы для самостоятельной работы.','') :
      teacher ? libraryView(true) : panel(current,'Твои учебные материалы.','')) +
      (!homework && teacher ? card('Интерактивы по ссылке',
        '<p>Разминки, уроки и домашние задания, которые можно открыть и отправить ученику.</p>' +
        '<p><a href="./materials.html" target="_blank" rel="noopener">Открыть каталог интерактивов</a></p>') : '') +
      uploadForm(teacher,homework) + card('Файлы', materialGallery(materials,teacher,homework));

  }
  if (current === 'Виртуальный класс') {
    if (classroom || rehearsal) return liveClassroomView(classroom || rehearsal);
    if (teacher) await Promise.all([people(),cloudLessons()]);
    const accounts = teacher ? accountOptions() : '';
    const rooms = await table('classroom_sessions','?select=id,created_at,student_account_id,title:lesson->>title,level:lesson->>level&active=eq.true&order=created_at.desc');
    workspaceData.rooms = rooms;
    const saved = teacher ? studioRead() : [];
    const selected = teacher && studioDraft?.blocks?.length ? studioDraft : null;
    const title = '<div class="class-home-hero"><div><h1>Виртуальный класс</h1><p>' +
      (teacher ? 'Выбери урок, открой предпросмотр или начни занятие с учеником.' :
        'Здесь появляются занятия, которые открывает преподаватель.') + '</p></div>' +
      (teacher ? control('class-new','Создать урок') : '') + '</div>';
    const start = selected ? '<section class="class-hub-card"><h2>' + E(selected.title) + '</h2><p>' +
      E(selected.level) + ' · Заданий: ' + selected.blocks.length + '</p><div class="class-hub-actions">' +
      control('class-rehearse','Предпросмотр') + control('class-edit','Редактировать') + '</div>' +
      (accounts ? '<form data-submit="classroom" class="workspace-form"><label>Ученик<select name="student_account_id" required>' +
        accounts + '</select></label><button class="primary">Начать совместный урок</button></form>' :
        '<p>Для совместного урока нужен подключённый аккаунт ученика.</p>' + control('class-invitations','Открыть список учеников')) +
      '</section>' : '';
    const active = '<section class="class-hub-card"><h2>Открытые занятия</h2>' +
      (rooms.length ? rooms.map((room,i) => '<div class="class-room-tile"><div><strong>' + E(room.title || 'Совместный урок') +
        '</strong><small>' + E(room.level || '') + ' · ' + E(dateFormat.format(new Date(room.created_at))) + '</small></div>' +
        control('room-' + i, 'Войти') + '</div>').join('') : '<p class="quiet">Открытых занятий пока нет.</p>') + '</section>';
    const material = teacher ? '<section class="class-hub-card"><h2>Готовые уроки</h2>' +
      (saved.length ? '<div class="class-lesson-list">' + saved.map((lesson,i) =>
        '<button type="button" data-action="class-pick-' + i + '"><strong>' + E(lesson.title) + '</strong><small>' +
        E(lesson.level) + ' · Заданий: ' + lesson.blocks.length + '</small></button>'
      ).join('') + '</div>' : '<p class="quiet">Сохрани урок в мастерской, чтобы открыть его здесь.</p>') + '</section>' : '';
    const studentLinks = teacher ? '' : '<section class="class-hub-card"><h2>Мой класс</h2><p>Расписание и задания доступны даже вне занятия.</p><div class="class-hub-actions">' +
      shortcut('Расписание','Календарь') + shortcut('Домашние задания','Домашние задания') + '</div></section>';
    return title + '<div class="class-hub-grid">' + start + active + studentLinks + material + '</div>';
  }
  if (current === 'Telegram') return contactView(teacher);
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
  if (block.illustration === 'tea') return '<img class="cafe-lesson-image" src="./assets/tea-cup.jpg" alt="Чашка чая" width="500" height="667">';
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

function classroomView() { return liveClassroomView(classroom); }

async function disconnectRoom() {
  const previous = liveChannel;
  liveChannel = null;
  endRoomTools();
  if (previous && liveClient) await liveClient.removeChannel(previous);
}

async function enterRoom(id) {
  await disconnectRoom();
  const [room] = await table('classroom_sessions','?id=eq.' + encodeURIComponent(id));
  if (!room?.active) throw Error('Класс уже завершён.');
  classroom = room;
  rehearsal = null;
  beginRoomTools(id);
  refresh();
  syncRoomTools(id).catch(() => workspaceStatus('Не удалось загрузить инструменты урока.'));
  // Polling keeps the classroom usable when a network blocks WebSockets.
  let refreshRoom = async () => {
    if (!token || classroom?.id !== id) return;
    const [latest] = await table('classroom_sessions','?id=eq.' + encodeURIComponent(id));
    if (classroom?.id !== id) return;
    if (!latest?.active || latest.section !== classroom.section) {
      classroom = latest?.active ? latest : null;
      if (!classroom) { clearInterval(workspaceData.roomPoll); await disconnectRoom(); }
      if (page === 'Виртуальный класс') refresh();
    }
  };
  clearInterval(workspaceData.roomPoll);
  workspaceData.roomPoll = setInterval(() => Promise.allSettled([refreshRoom(),syncRoomTools(id)]), 4000);
  if (!window.supabase) return;
  liveClient ??= window.supabase.createClient(API, KEY, {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
  });
  await liveClient.realtime.setAuth(token);
  const channel = liveClient.channel('classroom-' + id)
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'classroom_sessions',filter:'id=eq.' + id},
      () => refreshRoom().catch(() => {}));
  for (const name of roomTables) {
    for (const event of ['INSERT','UPDATE']) {
      channel.on('postgres_changes',{event,schema:'public',table:name,filter:'room_id=eq.' + id},
        () => syncRoomTools(id).catch(() => {}));
    }
  }
  liveChannel = channel.subscribe();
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
  if (current === 'Мой словарь') {
    byId('main').innerHTML = dictionary();
    if (!teacherMode()) table('classroom_vocabulary','?select=hanzi,pinyin,translation&order=created_at.desc&limit=300')
      .then(words => {
        if (request !== viewRequest) return;
        const unique = [...new Map(words.slice().reverse().map(word => [word.hanzi,word])).values()].reverse();
        workspaceData.savedWords = unique;
        byId('main').insertAdjacentHTML('afterbegin',card('Слова с моих уроков',roomWords(unique)));
      }).catch(() => { if (request === viewRequest) workspaceStatus('Не удалось загрузить слова с уроков.'); });
    return;
  }
  if (current === 'Конструктор') {
    if (teacherMode() && studioDraft?.blocks?.length) {
      byId('main').querySelector('.studio-actions')?.insertAdjacentHTML('beforeend',control('open-class','Открыть в виртуальном классе'));
    }
    if (teacherMode() && !studioPreview) {
      byId('main').querySelector('.studio-actions')?.insertAdjacentHTML('beforeend',control('studio-cafe','Урок по шаблону «В кафе»'));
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
  selectedClassId = null;
  selectedStudent = null; financePeriod = moscowDate().slice(0,7);
  viewRequest++; classroom = null; rehearsal = null;
  clearInterval(workspaceData.roomPoll);
  for (const key of Object.keys(workspaceData)) delete workspaceData[key];
  const pending = disconnectRoom();
  await originalSignOut();
  await pending;
};

installUploadEvents(byId('main'));
byId('main').addEventListener('input', roomInput);

byId('main').addEventListener('input', event => {
  if (event.target.id !== 'dictionary-search') return;
  dictionaryQuery = event.target.value;
  const rendered = document.createElement('div');
  rendered.innerHTML = dictionary();
  byId('dictionary-results').replaceChildren(...rendered.querySelector('#dictionary-results').childNodes);
});

byId('main').addEventListener('change', async event => {
  if (event.target.matches('[data-material-kind]')) {
    const kind = event.target.value;
    for (const entry of event.target.closest('.material-gallery').querySelectorAll('[data-kind]')) entry.hidden = Boolean(kind && entry.dataset.kind !== kind);
    return;
  }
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
    else if (action === 'permanent-classes') { selectedClassId = null; refresh(); }
    else if (/^permanent-class-\d+$/.test(action)) {
      selectedClassId = workspaceData.people[Number(action.slice(16))]?.id ?? null;
      refresh();
    }
    else if (teacherMode() && action.startsWith('student-card-')) {
      selectedStudent = workspaceData.people[Number(action.slice(13))]?.id;
      go('Ученики');
    } else if (action === 'student-list') {
      selectedStudent = null;
      refresh();
    } else if (teacherMode() && action.startsWith('finance-month-')) {
      financePeriod = action.slice(14);
      refresh();
    } else if (teacherMode() && ['finance-prev-year','finance-next-year'].includes(action)) {
      financePeriod = String(Number(financePeriod.slice(0,4)) + (action==='finance-prev-year' ? -1 : 1)) + financePeriod.slice(4);
      refresh();
    }
    else if (action === 'open-class') go('Виртуальный класс');
    else if (action === 'studio-cafe' && teacherMode()) {
      if (studioDraft?.blocks.length && !confirm('Открыть новый урок по шаблону? Сохрани текущий черновик, если он ещё нужен.')) return;
      studioDraft = cafeLesson();
      studioPreview = false;
      refresh();
    }
    else if (action.startsWith('class-pick-') && teacherMode()) {
      const selected = studioRead()[Number(action.slice(11))];
      if (selected) { studioDraft = JSON.parse(JSON.stringify(selected)); studioPreview = false; refresh(); }
    } else if (action === 'class-new' && teacherMode()) studioNew();
    else if (action === 'class-edit' && teacherMode()) { studioPreview = false; go('Конструктор'); }
    else if (action === 'class-rehearse' && teacherMode() && studioDraft?.blocks.length) {
      rehearsal = {lesson:studioDraft,section:0,preview:true};
      roomTab = 'plan'; roomFocus = false; refresh();
    } else if (action === 'class-exit-preview') { rehearsal = null; refresh(); }
    else if (!teacherMode() && classroom && roomState && ['student-homework','student-lesson','student-follow'].includes(action)) {
      const state = roomState;
      if (action === 'student-homework') {
        const index = studentClassSection(classroom);
        if (state.homework === null) {
          state.homework = await table('learning_materials','?select=*&kind=eq.homework&order=created_at.desc');
          if (roomState !== state || page !== 'Виртуальный класс') return;
        }
        state.studentSection = index;
        state.studentView = 'homework';
      } else {
        if (action === 'student-follow') state.studentSection = null;
        state.studentView = 'lesson';
      }
      if (page === 'Виртуальный класс') refresh();
    } else if (!teacherMode() && classroom && roomState && /^student-section-\d+$/.test(action)) {
      const index = Number(action.slice(16));
      if (index >= 0 && index < classroom.lesson.blocks.length) {
        roomState.studentSection = index; refresh();
      }
    }
    else if (action === 'room-focus') toggleRoomFocus(button);
    else if (action.startsWith('room-tab-')) selectRoomTab(action.slice(9),button);
    else if (action === 'chat-language') showChatLanguage(button);
    else if (action === 'chat-speak') speakChinese(button.closest('.chat-language').dataset.hanzi);
    else if (action.startsWith('room-say-')) {
      const words = page === 'Мой словарь' ? workspaceData.savedWords : roomState?.words;
      const word = words?.[Number(action.slice(9))];
      if (word) speakChinese(word.hanzi);
    } else if (action === 'room-stop-timer' && teacherMode() && classroom) {
      await saveRoomTools(classroom.id,{timer_ends_at:null});
      await syncRoomTools(classroom.id);
    }
    else if (action === 'class-invitations') go('Ученики');
    else if (action === 'telegram-code') {
      const code = await table('rpc/get_telegram_code','','POST',{});
      byId('telegram-code').textContent = 'Отправь боту HanSpace команду /start ' + code + ' в течение 20 минут.';
    }
    else if (action.startsWith('invite-')) {
      const student = workspaceData.people[Number(action.slice(7))];
      const code = await table('rpc/create_student_invite','','POST',{record_id:student.id});
      byId('invite-result').textContent = 'Код для ученика, действует 7 дней: ' + code;
    } else if (action.startsWith('preview-file-') || action.startsWith('download-')) {
      const preview = action.startsWith('preview-file-');
      const files = button.closest('.class-homework') ? roomState?.homework : workspaceData.materials;
      await openMaterial(files?.[Number(action.slice(preview ? 13 : 9))],
        preview ? button.closest('article').querySelector('.material-preview') : undefined);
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
    } else if (/^room-\d+$/.test(action)) await enterRoom(workspaceData.rooms[Number(action.slice(5))].id);
    else if (action === 'leave') { classroom = null; clearInterval(workspaceData.roomPoll); await disconnectRoom(); refresh(); }
    else if (rehearsal && (['previous-section','next-section'].includes(action) || action.startsWith('room-jump-'))) {
      const section = action.startsWith('room-jump-') ? Number(action.slice(10)) :
        rehearsal.section + (action === 'next-section' ? 1 : -1);
      if (Number.isInteger(section) && section>=0 && section<rehearsal.lesson.blocks.length) {
        rehearsal.section = section; refresh();
      }
    }
    else if ((['end-room','previous-section','next-section'].includes(action) || action.startsWith('room-jump-')) && classroom && teacherMode()) {
      if (action === 'end-room' && !confirm('Завершить совместный урок?')) return;
      const section = action.startsWith('room-jump-') ? Number(action.slice(10)) :
        classroom.section + (action==='next-section' ? 1 : -1);
      if (action !== 'end-room' && (!Number.isInteger(section) || section<0 || section>=classroom.lesson.blocks.length)) return;
      const changes = action === 'end-room' ? {active:false} : {section};
      const [room] = await table('classroom_sessions','?id=eq.' + classroom.id,'PATCH',changes);
      classroom = room?.active ? room : null;
      if (!classroom) { clearInterval(workspaceData.roomPoll); await disconnectRoom(); }
      refresh();
    } else if (action.startsWith('word-')) speakChinese(vocabulary[Number(action.slice(5))][0]);
    else if (action === 'flip' || action === 'next-card') {
      if (action === 'next-card') { cardIndex = (cardIndex + 1) % vocabulary.length; cardsFlipped=false; }
      else cardsFlipped = !cardsFlipped;
      render();
    }
  } catch (error) { workspaceStatus(error.message); }
  finally { button.disabled = false; }
});

byId('main').addEventListener('submit', async event => {
  const form = event.target;
  const action = form.dataset.submit;
  if (!action || (!teacherMode() && action !== 'room-chat')) return;
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  const values = Object.fromEntries(new FormData(form));
  const teacher_id = studioOwner;
  try {
    if (action.startsWith('room-')) { await handleRoomForm(action,form); return; }
    if (action === 'class-post') {
      const record = workspaceData.people.find(item => item.id === selectedClassId);
      if (!record || !Object.hasOwn(classPostLabels,values.kind)) return;
      const title = values.title.trim(), body = values.body.trim();
      if (!title || !body) throw Error('Добавь название и содержание.');
      await table('class_posts','','POST',{student_record_id:record.id,kind:values.kind,title,body});
    }
    if (action === 'attach') {
      const material = workspaceData.lessonMaterials.find(m => m.id === values.material_id);
      if (!material || !studioDraft) return;
      studioDraft.blocks.push(materialBlock(material));
      refresh();
    }
    if (action === 'payment') await table('payment_records','','POST',{
      ...values,teacher_id,amount:Number(values.amount),subscription_id:values.subscription_id || null,
    });
    if (action === 'telegram-contact') {
      const telegram_username = values.telegram_username.trim().replace(/^@/,'');
      if (telegram_username && !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(telegram_username)) throw Error('Введи имя пользователя Telegram, например @username.');
      await table('teacher_contacts','?on_conflict=teacher_id','POST',{teacher_id,telegram_username:telegram_username || null},
        'resolution=merge-duplicates,return=representation');
    }
    if (action === 'subscription') await table('subscription_records','','POST',{
      ...values,teacher_id,amount:values.amount ? Number(values.amount) : null,total_lessons:Number(values.total_lessons),used_lessons:0,
    });
    if (action === 'lesson') await table('lesson_records','','POST',{
      ...values,teacher_id,starts_at:new Date(values.starts_at + '+03:00').toISOString(),status:'planned',duration_minutes:Number(values.duration_minutes),
    });
    if (action === 'material') {
      const {title,kind,student_account_id} = values;
      const file = queuedUploads.get(form) || values.file;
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
