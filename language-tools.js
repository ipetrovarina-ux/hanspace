'use strict';

const lessonGlosses = new Map([
  ['弄','делать, заниматься чем-либо'],['怎么弄','как это сделать'],['弄好','сделать, привести в готовность'],
  ['弄懂','разобраться, понять'],['弄错','ошибиться'],['弄丢','потерять'],['弄坏','сломать'],
  ['弄干净','почистить, сделать чистым'],['弄整齐','привести в порядок'],['钥匙','ключи'],
  ['手机','мобильный телефон'],['扫一下','быстро отсканировать'],['扫码支付','оплата по QR-коду'],
  ['网购','покупки в интернете'],['快递员','курьер'],['房东','арендодатель'],['房租','арендная плата'],
  ['出租','сдавать в аренду'],['入住','заселиться'],['收拾','убирать, приводить в порядок'],
  ['二维码','QR-код'],['个人信息','личные данные'],['保护','защищать'],['法律','закон'],['密码','пароль'],
  ['恐怕','боюсь, что'],['建议','советовать, совет'],['桌子','стол'],['干净','чистый'],['整齐','аккуратный'],
  ['在咖啡馆','в кафе'],['喝茶','пить чай'],['一杯茶','чашка чая'],['咖啡','кофе'],
  ['对不起','извините'],['不好意思','извините, неловко'],['谢谢','спасибо'],
]);

function bkrsLink(hanzi) {
  return '<a href="https://bkrs.info/slovo.php?ch=' + encodeURIComponent(hanzi) +
    '" target="_blank" rel="noopener noreferrer">БКРС</a>';
}

function chatLanguageData(text, roomWords, baseWords) {
  const segments = (text.match(/\p{Script=Han}+/gu) || []).join(' ').slice(0,120);
  const meanings = new Map(lessonGlosses);
  for (const [hanzi,,translation] of baseWords) meanings.set(hanzi,translation);
  for (const word of roomWords) {
    if (word.translation) meanings.set(word.hanzi,word.translation);
  }
  const exact = meanings.get(segments);
  const matches = [];
  if (exact) matches.push([segments,exact]);
  else {
    const keys = [...meanings.keys()].sort((a,b)=>b.length-a.length);
    for (let i=0;i<segments.length && matches.length<12;) {
      const match = keys.find(key=>segments.startsWith(key,i));
      if (match) {
        if (!matches.some(([word])=>word===match)) matches.push([match,meanings.get(match)]);
        i += match.length;
      } else i++;
    }
  }
  const roomPinyin = roomWords.find(word=>word.hanzi===segments)?.pinyin;
  const basePinyin = baseWords.find(([hanzi])=>hanzi===segments)?.[1];
  const pinyin = roomPinyin || window.pinyinPro?.pinyin?.(segments) || basePinyin || '';
  return {segments,pinyin,matches};
}

function showChatLanguage(button) {
  const bubble = button.closest('.room-message');
  const composer = button.closest('.room-chat-form');
  const textarea = composer?.elements.namedItem('body');
  const body = bubble?.querySelector('.room-message-body');
  const selection = window.getSelection?.();
  const selected = textarea?.value.slice(textarea.selectionStart,textarea.selectionEnd) ||
    (body?.contains(selection?.anchorNode) && body.contains(selection?.focusNode) ? selection.toString() : '');
  const target = (bubble || composer).querySelector('.chat-language');
  if (!target.hidden) { target.hidden = true; button.setAttribute('aria-expanded','false'); return; }
  const data = chatLanguageData(selected || textarea?.value || body?.textContent || '',roomState?.words || [],vocabulary);
  const tools = teacherMode() ? blankTools : (roomState?.tools || blankTools);
  const pinyin = tools.show_pinyin ? '<p>' + E(data.pinyin || 'Пиньинь пока недоступен.') + '</p>' : '';
  const glosses = tools.show_translation ? (data.matches.length ?
    '<ul>' + data.matches.map(([word,meaning])=>'<li><strong lang="zh">' + E(word) + '</strong> — ' + E(meaning) + ' · ' + bkrsLink(word) + '</li>').join('') + '</ul>' :
    '<p>Значения пока нет в словаре HanSpace.</p>') : '';
  target.innerHTML = data.segments ? '<strong lang="zh">' + E(data.segments) + '</strong>' + pinyin + glosses +
    '<div class="chat-language-actions">' + control('chat-speak','Озвучить') + (tools.show_translation ? bkrsLink(data.segments) : '') + '</div>' :
    '<p>Напиши или выдели китайское слово или фразу.</p>';
  target.dataset.hanzi = data.segments;
  target.hidden = false;
  button.setAttribute('aria-expanded','true');
}

let currentChineseSpeech;
function speakChinese(text,rate=1) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    alert('Озвучка недоступна в этом браузере.');
    return;
  }
  if (!text?.trim()) return;
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  const voice = voices.find(v=>/^(zh[-_](CN|Hans)(?:[-_]|$)|cmn[-_]CN$)/i.test(v.lang)) ||
    voices.find(v=>/^(zh|cmn)(?:[-_](TW|Hans|Hant))?$/i.test(v.lang));
  if (voices.length && !voice) {
    alert('Китайский голос не найден. Добавь китайский (мандаринский) голос в настройках устройства.');
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text.trim());
  utterance.lang = voice?.lang || 'zh-CN';
  if (voice) utterance.voice=voice;
  utterance.rate=rate;
  utterance.onerror=event=>{
    if (!['canceled','interrupted'].includes(event.error)) alert('Озвучка не запустилась. Проверь китайский голос в настройках устройства.');
  };
  synth.cancel();
  currentChineseSpeech=utterance;
  synth.resume();
  synth.speak(currentChineseSpeech);
}
window.speechSynthesis?.getVoices();
