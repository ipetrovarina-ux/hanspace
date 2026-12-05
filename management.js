'use strict';

const moscowDate = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let financePeriod = moscowDate().slice(0,7);
let selectedStudent = null;
const monthsShort = ['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
const monthFormatter = new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'UTC'});
const displayDate = new Intl.DateTimeFormat('ru',{dateStyle:'medium',timeZone:'UTC'});
const dateLabel = value => value ? displayDate.format(new Date(value + 'T12:00:00Z')) : '—';
const isCredit = payment => payment.source_note?.includes(' · credit · ');
const payAmount = payment => E(rubles(Number(payment.amount),payment.currency));

function monthlyTotals(payments) {
  const totals = {};
  for (const payment of payments) {
    if (isCredit(payment)) continue;
    totals[payment.currency] = (totals[payment.currency] || 0) + Math.round(Number(payment.amount)*100);
  }
  return Object.entries(totals).map(([currency,cents])=>rubles(cents/100,currency));
}

async function paymentRows(query) {
  const rows = [];
  for (let offset=0;;offset+=200) {
    const batch = await table('payment_records',query + '&order=paid_on.desc,id.desc&limit=200&offset=' + offset);
    rows.push(...batch);
    if (batch.length<200) return rows;
  }
}

function paymentForm(student, packages = [], period = financePeriod) {
  const date = moscowDate();
  const studentField = student ? '<input type="hidden" name="student_id" value="' + attribute(student.id) + '">' :
    '<label>Ученик<select name="student_id" required>' + peopleOptions() + '</select></label>';
  const packageField = student && packages.length ? '<label>Абонемент<select name="subscription_id"><option value="">Без привязки</option>' +
    packages.map(p=>'<option value="' + attribute(p.id) + '">' + E(packageLabel(p)) + '</option>').join('') + '</select></label>' : '';
  return '<form data-submit="payment" class="workspace-form">' + studentField + packageField +
    '<label>Сумма<input type="number" name="amount" min="0.01" step="0.01" required></label>' +
    '<label>Валюта<select name="currency"><option value="RUB">₽ Рубли</option><option value="CNY"' +
    (student?.currency==='CNY' ? ' selected' : '') + '>¥ Юани</option></select></label>' +
    '<label>Дата оплаты<input name="paid_on" type="date" value="' +
    (date.startsWith(period) ? date : '') + '" required></label><button class="primary">Записать оплату</button></form>';
}

function paymentTable(rows,names,packages = []) {
  const labels = new Map(packages.map(p=>[p.id,packageLabel(p)]));
  return readableTable(['Дата оплаты','Ученик','Сумма','Абонемент / примечание'], rows.map(p=>[
    E(dateLabel(p.paid_on)), E(names[p.student_id] || '—'), payAmount(p),
    E(labels.get(p.subscription_id) || p.source_note || '—'),
  ]));
}

async function financesView() {
  const year = Number(financePeriod.slice(0,4));
  const [names,payments] = await Promise.all([people(),paymentRows('?select=*&paid_on=gte.'+
    year+'-01-01&paid_on=lt.'+(year+1)+'-01-01')]);
  const groups = Array.from({length:12},()=>[]);
  for (const p of payments) groups[Number(p.paid_on.slice(5,7))-1].push(p);
  const rows = groups[Number(financePeriod.slice(5,7))-1];
  const totals = monthlyTotals(rows);
  return panel('Финансы','Поступления по дате фактической оплаты.',
    '<section class="finance-overview"><div class="finance-year"><h2>' + year +
    '</h2><div>' + control('finance-prev-year','← Предыдущий год') + control('finance-next-year','Следующий год →') +
    '</div></div><div class="finance-months">' + groups.map((month,index)=>{
      const value = year+'-'+String(index+1).padStart(2,'0');
      return '<button type="button" data-action="finance-month-' + value + '" aria-pressed="' + (value===financePeriod) +
        '"><strong>' + monthsShort[index] + '</strong><small>' + E(monthlyTotals(month).join(' · ') || '—') + '</small></button>';
    }).join('') + '</div></section>' +
    card(monthFormatter.format(new Date(financePeriod+'-01T12:00:00Z')),
      '<div class="finance-totals">'+(totals.length ? totals.map(t=>'<strong>'+E(t)+'</strong>').join('') : '<p>В этом месяце поступлений нет.</p>') +
      '</div>' + paymentTable(rows,names)) +
    '<details class="card"><summary>Записать оплату</summary>' + paymentForm(null) + '</details>');
}

function packageLabel(p) {
  return p.total_lessons + ' занятий' + (p.amount != null && p.currency ? ' · ' + rubles(p.amount,p.currency) : '') +
    (p.source_note ? ' · ' + p.source_note : '');
}

function packageCards(packages,payments) {
  if (!packages.length) return '<p class="quiet">Абонементов пока нет.</p>';
  return '<div class="package-list">'+packages.map(p=>{
    const paid = payments.filter(row=>row.subscription_id===p.id && !isCredit(row));
    const remaining = p.used_lessons == null ? null : Math.max(0,p.total_lessons-p.used_lessons);
    return '<details class="package-card"><summary><strong>' + E(p.total_lessons + ' занятий') +
      '</strong><span>' + E(remaining===null ? 'Остаток неизвестен' : 'Осталось ' + remaining) +
      '</span></summary>' + (remaining===null ? '' : '<progress aria-label="Использовано занятий" max="' +
        attribute(p.total_lessons) + '" value="' + attribute(p.used_lessons) + '"></progress>') +
      '<p>' + E(p.amount != null && p.currency ? rubles(p.amount,p.currency) : 'Стоимость не указана') + '</p>' +
      (p.source_note ? '<p>' + E(p.source_note) + '</p>' : '') +
      (paid.length ? '<ul>' + paid.map(x=>'<li>'+E(dateLabel(x.paid_on))+' · '+payAmount(x)+'</li>').join('')+'</ul>' :
        '<p class="quiet">Привязанных оплат пока нет. Общая история ниже.</p>') + '</details>';
  }).join('') + '</div>';
}

async function studentFinanceView(student) {
  const filter = '?select=*&student_id=eq.' + encodeURIComponent(student.id);
  const [packages,payments] = await Promise.all([table('subscription_records',filter),paymentRows(filter)]);
  const recent = payments.find(p=>!isCredit(p));
  return panel(student.display_name,[student.level,student.duration_minutes ? student.duration_minutes + ' мин' : '',student.currency ? displayRate(student) : ''].filter(Boolean).join(' · '),
    control('student-list','← К списку учеников') + card('Последняя оплата',recent ?
      '<div class="finance-totals"><strong>' + payAmount(recent) + '</strong><span>' + E(dateLabel(recent.paid_on)) + '</span></div>' :
      '<p>Записей об оплате пока нет.</p>') +
    card('Абонементы',packageCards(packages,payments)) +
    card('История оплат',paymentTable(payments,{[student.id]:student.display_name},packages)) +
    card('Записать оплату',paymentForm(student,packages,moscowDate().slice(0,7))));
}

async function contactView(teacher) {
  const contacts = await table('teacher_contacts','?select=telegram_username');
  if (teacher) return panel('Telegram','Личная переписка с учениками.',card('Твой профиль',
    '<form data-submit="telegram-contact" class="workspace-form"><label>Имя пользователя в Telegram' +
    '<input name="telegram_username" placeholder="@username" value="' + attribute(contacts[0]?.telegram_username) +
    '" maxlength="33" autocomplete="off"></label><button class="primary">Сохранить контакт</button></form>' +
    '<p class="quiet">Подключённые ученики увидят кнопку для перехода в твою личку.</p>'));
  const usernames = contacts.map(c=>c.telegram_username).filter(name=>/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(name));
  return panel('Telegram','Связь с преподавателем.',card('Преподаватель',usernames.length ?
    usernames.map(name=>'<p><a href="https://t.me/'+encodeURIComponent(name)+'" target="_blank" rel="noopener noreferrer">Написать в Telegram · @'+E(name)+'</a></p>').join('') :
    '<p>Преподаватель пока не добавил контакт.</p>') +
    card('Напоминания',control('telegram-code','Получить код подключения бота') + '<p id="telegram-code" role="status"></p>'));
}

function uploadForm(teacher,homework) {
  if (!teacher) return '';
  return '<details class="card library-upload"><summary>Загрузить материал</summary><form data-submit="material">' +
    '<label class="upload-drop"><input class="upload-input" type="file" name="file" ' +
    'accept=".pdf,.pptx,.ogg,.mp3,.m4a"><strong>Выбрать файл</strong><span>Или перетащи его сюда</span>' +
    '<small data-file-name>PDF, PPTX, аудио · до 25 МБ</small></label><div class="workspace-form">' +
    '<label>Название<input name="title" maxlength="255" required></label><label>Тип<select name="kind">' +
    Object.entries(materialKinds).filter(([key])=>!homework || key==='homework').map(([key,value])=>
      '<option value="' + key + '">' + value + '</option>').join('') + '</select></label>' +
    '<label>Доступ<select name="student_account_id"><option value="">Только преподаватель</option>' + accountOptions() +
    '</select></label><button class="primary">Сохранить в библиотеку</button></div></form></details>';
}

const queuedUploads = new WeakMap();
function chooseUpload(form,file) {
  if (!file) return;
  queuedUploads.set(form,file);
  form.querySelector('[data-file-name]').textContent = file.name;
  if (!form.elements.title.value) form.elements.title.value = file.name.replace(/\.[^.]+$/,'').slice(0,255);
  const extension = file.name.split('.').pop().toLowerCase();
  if (form.elements.kind.options.length>1) {
    if (extension==='pptx') form.elements.kind.value='presentation';
    else if (extension==='pdf') form.elements.kind.value='textbook';
    else if (['ogg','mp3','m4a'].includes(extension)) form.elements.kind.value='audio';
  }
}

function installUploadEvents(main) {
  main.addEventListener('change',event=>{
    if (event.target.matches('.upload-input')) chooseUpload(event.target.form,event.target.files[0]);
  });
  main.addEventListener('dragover',event=>{
    if (event.target.closest('.upload-drop')) event.preventDefault();
  });
  main.addEventListener('drop',event=>{
    const zone=event.target.closest('.upload-drop');
    if (!zone) return;
    event.preventDefault();
    chooseUpload(zone.closest('form'),event.dataTransfer.files[0]);
  });
}

function cafeLesson() {
  return {id:crypto.randomUUID(),title:'在咖啡馆 · В кафе',level:'HSK 1',blocks:[
    {type:'Разминка',text:'看图片。你想喝什么？\nПосмотри на фото. Что ты хочешь выпить?',illustration:'tea'},
    {type:'Текст',text:'A：你好！你想喝什么？\nB：我想喝一杯茶。\nA：好的。还要别的吗？\nB：不用了，谢谢！'},
    {type:'Аудирование',text:'Послушай и впиши напиток по-китайски.',options:'我想喝一杯茶。',answer:'茶'},
    {type:'Соедини пары',text:'Соедини напитки с переводом.',options:'茶 | чай\n咖啡 | кофе\n水 | вода',answer:''},
    {type:'Тест',text:'Как заказать чашку кофе?',options:'我想喝一杯茶。\n我想喝一杯咖啡。\n我要一杯水。',answer:'我想喝一杯咖啡。'},
    {type:'Диалог',text:'Закажите напиток в кафе. Затем поменяйтесь ролями. Используйте 我想喝… и 还要别的吗？'},
  ].map(block=>({answer:'',options:'',...block}))};
}
