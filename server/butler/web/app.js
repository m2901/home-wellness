import { createContext, html, render, useContext, useEffect, useRef, useState } from '/lib/preact.js';

/** Someone in the family on their own phone, who came in through a private link. */
const GUEST = location.pathname.startsWith('/guest');
const API = GUEST ? '/guest/api' : '/api';
const post = async (action, body = {}) => {
  const res = await fetch(`${API}/do/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(reply.error ?? 'Something went wrong. Please try again.');
};
const day = (d, o = { day: 'numeric', month: 'long' }) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

/** The wording of every button and heading, by language. English is the key. Checked by test/words.test.ts. */
const WORDS = await fetch('/words.json').then((r) => r.json()).catch(() => ({}));
const LOCALE = (lang) => ({ en: 'en-GB', hi: 'en-GB', od: 'or-IN' }[lang] ?? `${lang}-IN`);
/** Chrome has no Punjabi or Odia dates of its own. */
const DATES = {
  pa: { long: 'ਜਨਵਰੀ ਫ਼ਰਵਰੀ ਮਾਰਚ ਅਪ੍ਰੈਲ ਮਈ ਜੂਨ ਜੁਲਾਈ ਅਗਸਤ ਸਤੰਬਰ ਅਕਤੂਬਰ ਨਵੰਬਰ ਦਸੰਬਰ', short: 'ਜਨ ਫ਼ਰ ਮਾਰਚ ਅਪ੍ਰੈ ਮਈ ਜੂਨ ਜੁਲਾ ਅਗ ਸਤੰ ਅਕਤੂ ਨਵੰ ਦਸੰ', weekday: 'ਐਤਵਾਰ ਸੋਮਵਾਰ ਮੰਗਲਵਾਰ ਬੁੱਧਵਾਰ ਵੀਰਵਾਰ ਸ਼ੁੱਕਰਵਾਰ ਸ਼ਨੀਵਾਰ' },
  od: { long: 'ଜାନୁଆରୀ ଫେବୃଆରୀ ମାର୍ଚ୍ଚ ଅପ୍ରେଲ ମଇ ଜୁନ ଜୁଲାଇ ଅଗଷ୍ଟ ସେପ୍ଟେମ୍ବର ଅକ୍ଟୋବର ନଭେମ୍ବର ଡିସେମ୍ବର', short: 'ଜାନୁ ଫେବୃ ମାର୍ଚ୍ଚ ଅପ୍ରେ ମଇ ଜୁନ ଜୁଲା ଅଗ ସେପ୍ଟେ ଅକ୍ଟୋ ନଭେ ଡିସେ', weekday: 'ରବିବାର ସୋମବାର ମଙ୍ଗଳବାର ବୁଧବାର ଗୁରୁବାର ଶୁକ୍ରବାର ଶନିବାର' },
};
function ownDay(names, d, o) {
  const at = new Date(`${d}T00:00:00Z`);
  const date = [o.day && at.getUTCDate(), o.month && names[o.month === 'short' ? 'short' : 'long'].split(' ')[at.getUTCMonth()], o.year && at.getUTCFullYear()].filter(Boolean).join(' ');
  return [o.weekday && names.weekday.split(' ')[at.getUTCDay()], date].filter(Boolean).join(', ');
}
const Lang = createContext('en');
const known = new Map();
function wordsFor(lang) {
  if (!known.has(lang)) known.set(lang, makeWords(lang));
  return known.get(lang);
}
function makeWords(lang) {
  const list = Object.fromEntries(Object.entries(WORDS).map(([text, said]) => [text, said[lang] ?? text]));
  const w = (text, names = {}) => (list[text] ?? text).replace(/\{(\w+)\}/g, (_, k) => names[k] ?? '');
  /** For sentences the server wrote. Finds the wording even with a name in it, or leaves it as it is. */
  w.any = (text) => {
    if (list[text]) return list[text];
    for (const key of Object.keys(list)) {
      if (!key.includes('{')) continue;
      const slots = [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      const found = new RegExp(`^${key.split(/\{\w+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`).exec(text);
      if (found) return w(key, Object.fromEntries(slots.map((slot, i) => [slot, found[i + 1]])));
    }
    return text;
  };
  w.day = (d, o = { day: 'numeric', month: 'long' }) => (DATES[lang] ? ownDay(DATES[lang], d, o) : new Date(`${d}T00:00:00Z`).toLocaleDateString(`${LOCALE(lang)}-u-nu-latn`, { ...o, timeZone: 'UTC' }));
  return w;
}
const useWords = () => wordsFor(useContext(Lang));

// Phone numbers stay in this browser. They are never sent to the server or to Sarvam.
const numbers = {
  key: (me, to) => `aarohi-number:${GUEST ? 'guest:' : ''}${me}>${to}`,
  get(me, to) { try { return localStorage.getItem(this.key(me, to)) ?? ''; } catch { return ''; } },
  /** False if it isn't a phone number. Empty removes it. */
  set(me, to, typed) {
    const n = typed.trim().replace(/[\s().-]/g, '');
    if (n && !/^\+?\d{8,15}$/.test(n)) return false;
    try { if (n) localStorage.setItem(this.key(me, to), n); else localStorage.removeItem(this.key(me, to)); } catch { return false; }
    return true;
  },
  clear() { try { for (const k of Object.keys(localStorage)) if (k.startsWith('aarohi-number:') && !k.startsWith('aarohi-number:guest:')) localStorage.removeItem(k); } catch {} },
};
function NumberForm({ me, to, name, saved, cancel, action = 'Save' }) {
  const w = useWords();
  const [n, setN] = useState(numbers.get(me, to));
  const root = useRef(null);
  useEffect(() => { root.current.scrollIntoView({ block: 'nearest' }); }, []);
  const [error, setError] = useState('');
  return html`<form class="compose" ref=${root} onSubmit=${(e) => { e.preventDefault(); if ((action !== 'Save' && !n.trim()) || !numbers.set(me, to, n)) setError(w('Check the number. For example: +91 98765 43210')); else saved(numbers.get(me, to)); }}>
    <label>${w('{name}’s phone number', { name })}<input type="tel" autocomplete="off" placeholder="+91 98765 43210" value=${n} onInput=${(e) => setN(e.target.value)}/></label>
    <small>${w('Saved only in this browser. Aarohi never sees it, and never dials it. You press Call.')}</small>
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow">${w(action)}</button><button type="button" class="plain" onClick=${cancel}>${w('Cancel')}</button></div></form>`;
}

// Voice. Free by default: the browser reads butler notes aloud.
let current = null;
function stop() {
  current?.audio?.pause();
  window.speechSynthesis?.cancel();
  current?.done();
  current = null;
}
const canPlay = (item, use) => item.audio || (use.voice && item.from === 'butler');
function play(item, who, use, done) {
  stop();
  const me = current = { done };
  const end = () => { if (current === me) { current = null; done(); } };
  const read = () => {
    if (current !== me) return;
    if (!window.speechSynthesis) return end();
    const u = new SpeechSynthesisUtterance(item.speech ?? item.text);
    const hindi = /[\u0900-\u097F]/.test(u.text) || item.speech;
    u.lang = item.locale ?? (hindi ? 'hi-IN' : 'en-IN');
    const voice = (window.speechSynthesis?.getVoices() ?? []).find((v) => v.lang.replace('_', '-') === u.lang);
    if (voice) u.voice = voice;
    u.onend = u.onerror = end;
    window.speechSynthesis?.speak(u);
  };
  if (!canPlay(item, use)) return read();
  me.audio = new Audio(item.audio ? `${API}/audio/${item.audio}?as=${who}` : `${API}/speak/${item.id}?as=${who}`);
  me.audio.onended = end;
  me.audio.onerror = read;
  me.audio.play().catch((why) => { if (why.name === 'NotAllowedError') end(); });
}

const Play = () => html`<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 2.5v15l13-7.5z"/></svg>`;
const Stop = () => html`<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/></svg>`;
const Clip = () => html`<svg viewBox="0 0 20 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M14 7v10a4.5 4.5 0 0 1-9 0V6a3 3 0 0 1 6 0v10a1.300 1.300 0 0 1-2.600 0V8"/></svg>`;
const Mic = () => html`<svg viewBox="0 0 20 26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="6" y="1.5" width="8" height="14" rx="4" fill="currentColor"/><path d="M2 12a8 8 0 0 0 16 0M10 20v4"/></svg>`;

/** Aarohi, cut out of the team's own picture. Blinking and talking are small layers on top. Moods: listen, think, talk, happy, concern. */
const Aarohi = ({ mood = '' }) => html`<div class=${`aarohi ${mood}`} aria-hidden="true"><div>
  ${['calm', 'happy', 'concern'].map((face) => html`<img key=${face} src=${`/aarohi/${face}.webp`} alt="" class=${face === (['happy', 'concern'].includes(mood) ? mood : 'calm') ? 'on' : ''}/>`)}
  <img class="blink" src="/aarohi/blink.webp" alt=""/>${mood === 'talk' && html`<img class="mouth" src="/aarohi/talk.webp" alt=""/>`}
</div></div>`;

/** Adds a link or a file. Aarohi reads it, and asks before sending it to anyone. */
function Attach({ v, use, types, close }) {
  const w = useWords();
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      let id;
      if (file) {
        const res = await fetch(`${API}/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        const reply = await res.json();
        if (!res.ok) throw new Error(reply.error);
        id = reply.id;
      }
      post('attach', { as: v.me.id, ...(id ? { file: id } : { url }) }).catch(() => {});
      close();
    } catch (x) { setError(x.message); setBusy(false); }
  }
  return html`<form class="say compose" onSubmit=${send}><b>${w('Add a link or a file')}</b>
    ${!file && html`<label>${w('Link')}<input type="text" inputmode="url" autocapitalize="none" autocorrect="off" placeholder="https://" value=${url} onInput=${(e) => setUrl(e.target.value)}/></label>`}
    ${!url && html`<label>${w('Or a photo, PDF or Word file')}<input type="file" accept=${types} onChange=${(e) => setFile(e.target.files[0] ?? null)}/></label>`}
    <small>${use.mind ? w('I read it and ask you before sending it to anyone. Files go to Sarvam to be read, and it can keep them for up to 8 days.') : w('Links and text files only. Photos, PDFs and Word files need Sarvam’s “Understanding” switched on.')}</small>
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow" disabled=${busy || (!url.trim() && !file)}>${w('Read it')}</button><button type="button" class="plain" onClick=${close}>${w('Cancel')}</button></div></form>`;
}

/** Records a note, or takes typed words. Sends nothing until Send is pressed. */
function Composer({ voice, sample, use, submit, cancel, listening, action = 'Send', start = '' }) {
  const w = useWords();
  const [text, setText] = useState(start);
  const [state, setState] = useState('idle');
  const [take, setTake] = useState(null);
  const [error, setError] = useState('');
  const rec = useRef(null);
  const root = useRef(null);
  useEffect(() => () => { rec.current?.close(); listening?.(false); }, []);
  useEffect(() => { listening?.(state === 'recording'); }, [state]);
  useEffect(() => { // Keeps Send in view without moving the page.
    const box = root.current.closest('.body');
    if (!box) return;
    const below = root.current.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 12;
    if (below > 0) box.scrollTop += below;
  }, [take, error, voice]);

  async function record() {
    setError(''); setTake(null); stop();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return setError(w('The microphone isn’t available. Type the words instead.')); }
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const context = new AudioContext();
    const meter = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(meter);
    context.resume().catch(() => {});
    const samples = new Float32Array(meter.fftSize);
    let measured = 0;
    let loud = 0;
    const timer = setInterval(() => {
      if (context.state !== 'running') return;
      measured++;
      meter.getFloatTimeDomainData(samples);
      if (Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length) > 0.01) loud++;
    }, 100);
    // Free speech-to-text, where the browser has it (Chrome sends the sound to Google).
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    let listener = null;
    if (!use.voice && Recognition) {
      listener = new Recognition();
      Object.assign(listener, { lang: use.locale ?? 'hi-IN', continuous: true, interimResults: true });
      listener.onresult = (e) => setText([...e.results].map((r) => r[0].transcript).join(' ').trim());
      listener.onerror = () => {};
      try { listener.start(); } catch { listener = null; }
    }
    const limit = setTimeout(() => recorder.state === 'recording' && recorder.stop(), 30_000);
    const close = () => { clearInterval(timer); clearTimeout(limit); listener?.stop(); stream.getTracks().forEach((t) => t.stop()); if (context.state !== 'closed') context.close(); };
    let left = false;
    rec.current = { stop: () => recorder.stop(), close: () => { left = true; if (recorder.state === 'recording') recorder.stop(); close(); } };
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      close();
      if (left) return;
      // Some phones never start the meter. Then the recording itself decides.
      if (loud < 3 && measured > 3) { setState('idle'); return setError(w('I couldn’t hear anything. Try again closer to the microphone, or type.')); }
      try {
        setState('busy');
        const blob = new Blob(chunks, { type: recorder.mimeType });
        const res = await fetch(`${API}/audio`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        const { id, error } = await res.json();
        if (!res.ok) throw new Error(error);
        setTake({ id, url: URL.createObjectURL(blob) });
        if (use.voice) {
          const heard = await (await fetch(`${API}/transcribe/${id}?as=${use.as}`, { method: 'POST' })).json();
          if (heard.error) setError(heard.error); else setText(heard.text);
        }
      } catch (e) { setError(e.message); }
      setState('idle');
    };
    recorder.start();
    setText(''); setState('recording');
  }
  async function send() {
    setState('busy');
    try { await submit({ text: text.trim(), audio: take?.id }); }
    catch (e) { setError(e.message); setState('idle'); }
  }
  return html`<div class="compose" ref=${root}>
    ${voice && html`<button class=${`record ${state === 'recording' ? 'on' : ''}`} disabled=${state === 'busy'} aria-label=${w(state === 'recording' ? 'Stop recording' : 'Record')} onClick=${() => (state === 'recording' ? rec.current.stop() : record())}>${state === 'recording' ? html`<${Stop}/>` : html`<${Mic}/>`}</button>`}
    ${take && html`<audio controls src=${take.url} style="width:100%"></audio>`}
    <label>${w(voice ? (take ? 'Words heard (correct them if needed)' : action === 'Send' ? 'Or type the words, and the browser will speak them' : 'Or type it') : 'Your message')}
      <textarea value=${text} onInput=${(e) => setText(e.target.value)}></textarea></label>
    ${sample && !take && state === 'idle' && html`<button onClick=${() => setText(sample)}>${w('Use a sample answer')}</button>`}
    ${take && !text && html`<small>${w('Without words, the note is still sent, but Aarohi can’t remember anything from it.')}</small>`}
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow" disabled=${state !== 'idle' || (!text.trim() && !take)} onClick=${send}>${w(action)}</button><button class="plain" onClick=${cancel}>${w('Cancel')}</button></div>
  </div>`;
}

function DetailsForm({ member, submit, skip, cancel = 'Cancel' }) {
  const w = useWords();
  const [form, setForm] = useState({ birthday: member?.birthday ?? '', anniversary: member?.anniversary ?? '', gender: member?.gender ?? '' });
  const [error, setError] = useState('');
  const field = (name) => ({ value: form[name], onInput: (e) => setForm({ ...form, [name]: e.target.value }) });
  return html`<form class="compose" onSubmit=${(e) => { e.preventDefault(); submit(form).catch((x) => setError(x.message)); }}>
    <small>${w('People in your homes can see these dates.')}</small>
    <label>${w('Birthday')}<input type="date" ...${field('birthday')}/></label>
    <label>${w('Anniversary (if any)')}<input type="date" ...${field('anniversary')}/></label>
    <label>${w('Gender')}<select ...${field('gender')}><option value="">${w('Not set')}</option><option value="male">${w('Male')}</option><option value="female">${w('Female')}</option></select></label>
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow">${w('Save')}</button><button type="button" class="plain" onClick=${skip}>${w(cancel)}</button></div>
  </form>`;
}

const WAVE = [40, 70, 95, 60, 35, 80, 100, 55, 75, 45, 90, 65, 30, 70, 50, 85, 40, 60];
function Message({ item, v, use, ask, attach, talk, talking, listening }) {
  const w = useWords();
  const day = w.day;
  const [writing, setWriting] = useState(null);
  const open = item.choices && !item.picked;
  const act = (choice, extra) => post('act', { as: v.me.id, item: item.id, choice, ...extra });
  const [numbering, setNumbering] = useState(false);
  const them = v.goals.find((g) => g.to === item.callTo)?.name ?? '…';
  // Only this press opens the phone's dialler. Without a number, a pretend call rings in the demo.
  const dial = (number) => { location.href = `tel:${number}`; ask(act('call', { dialled: true })); };
  const call = () => {
    const number = numbers.get(v.me.id, item.callTo);
    if (number) dial(number); else if (GUEST || use.away.includes(item.callTo)) setNumbering(true); else ask(act('call'));
  };
  const side = item.from === 'me' ? 'me' : item.from === 'butler' ? '' : 'other';
  const label = item.choices?.find((c) => c.id === item.picked)?.label;
  return html`<div class=${`msg ${side} ${item.kind} ${item.urgent ? 'urgent' : ''} ${open ? 'open' : ''}`}>
    ${side === 'other' && html`<span class="who">${item.fromName}</span>`}
    ${item.kind === 'voice' && html`<div class=${`player ${talking ? 'playing' : ''}`}>
      <button aria-label=${w(talking ? 'Stop' : 'Play voice note')} onClick=${() => talk(item)}>${talking ? html`<${Stop}/>` : html`<${Play}/>`}</button>
      <span class="wave">${WAVE.map((h) => html`<i style=${`height:${h}%`}></i>`)}</span></div>`}
    ${item.text}
    ${item.original && html`<p class="original"><small>${w(item.from === 'butler' ? 'Exact message' : 'Original')}</small>${item.original}</p>`}
    ${item.task && html`<ul class="steps">${item.task.steps.map((s) => html`<li class=${s.status}><span aria-hidden="true">${{ done: '✓', no: '–', failed: '!', asking: '?', doing: '…' }[s.status]}</span><span>${s.label}${{ asking: html`<small>${w('Waiting for your yes')}</small>`, no: html`<small>${w('Not done')}</small>`, failed: html`<small>${w('Didn’t work')}</small>` }[s.status]}</span></li>`)}</ul>
      <small role="status">${w({ working: 'Working…', asking: 'I need your answer below.', waiting: 'Waiting for a reply.', done: 'Finished.', stopped: 'Stopped.' }[item.task.state])}</small>
      ${!['done', 'stopped'].includes(item.task.state) && html`<button class="plain" onClick=${() => ask(post('stopTask', { as: v.me.id }))}>${w('Stop')}</button>`}`}
    ${item.options && html`<ol class="options">${item.options.map((o) => html`<li><b>${o.name}</b>${o.detail && html`<br/><small>${o.detail}</small>`}</li>`)}</ol>`}
    ${item.lines && html`<ul>${item.lines.map((l) => html`<li>${l}</li>`)}</ul>`}
    ${item.sources && html`<details><summary>${w('Where I got this')}</summary>${item.sources.map((s) => html`<p>${s.text}<br/><small>${s.source}${s.day ? `, ${day(s.day)}` : ''}</small></p>`)}</details>`}
    ${open && item.kind === 'details' && html`<${DetailsForm} member=${v.me} cancel="Skip" submit=${(f) => act('save', f)} skip=${() => ask(act('later'))}/>`}
    ${item.link && html`<p><a class="link" href=${item.link.url} target="_blank" rel="noreferrer">${item.link.label}</a></p>`}
    ${item.file && html`<p><a class="link" href=${`${API}/file/${item.file.id}?as=${v.me.id}`}>${item.file.name}</a></p>`}
    ${open && numbering && html`<${NumberForm} me=${v.me.id} to=${item.callTo} name=${them} action="Call" saved=${dial} cancel=${() => setNumbering(false)}/>`}
    ${open && !numbering && item.kind !== 'details' && (writing
      ? html`<${Composer} voice=${!['message', 'edit'].includes(writing)} start=${writing === 'edit' ? item.draft : ''} key=${writing} sample=${item.sample} listening=${listening} use=${use} submit=${(x) => act(writing, x)} cancel=${() => setWriting(null)}/>`
      : html`<div class="choices">${item.choices.map((c) => html`<button class=${c.id === 'later' && item.choices.length > 1 ? 'quiet' : ''} onClick=${() => (c.id === 'attach' ? attach() : c.id === 'call' && item.callTo ? call() : ['voice', 'message', 'note', 'edit'].includes(c.id) ? setWriting(c.id) : ask(act(c.id)))}>${c.label}</button>`)}</div>`)}
    ${label && !['voice', 'message', 'note', 'save'].includes(item.picked) && html`<span class="picked">${label}</span>`}
  </div>`;
}

function Chat({ v, use, types, ask, talk, playing, listening }) {
  const w = useWords();
  const day = w.day;
  const [text, setText] = useState('');
  const [talking, setTalking] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef(null);
  useEffect(() => { box.current.scrollTop = box.current.scrollHeight; }, [v.feed.length, v.thinking]);
  let last = null;
  return html`<div class="body" ref=${box} aria-live="polite">
      ${!v.feed.length && !v.thinking && html`<div class="msg">${w(v.homes.length ? 'Add your family in the Family tab. I’ll start once someone joins.' : 'Create a home in the Family tab, and I’ll get to work.')}</div>`}
      ${v.feed.map((item) => { const fresh = item.day !== last; last = item.day; return html`${fresh && html`<div class="day" key=${item.day}>${day(item.day)}</div>`}
        <${Message} key=${item.id} item=${item} v=${v} use=${use} ask=${ask} attach=${() => { setTalking(false); setAdding(true); }} talk=${talk} listening=${listening} talking=${playing === item.id}/>`; })}
      ${v.thinking && html`<div class="msg">${w('Thinking…')}</div>`}
    </div>
    ${adding && html`<${Attach} v=${v} use=${use} types=${types} close=${() => setAdding(false)}/>`}
    ${talking && html`<div class="say"><b>${v.replyTo ? w('Your reply to {name}', { name: v.replyTo }) : w('Talk to Aarohi')}</b><${Composer} voice listening=${listening} use=${use} sample=${v.feed.findLast((i) => i.kindOfCard === 'reply' && i.choices && !i.picked)?.sample} submit=${(x) => post('chat', { as: v.me.id, ...x }).then(() => setTalking(false))} cancel=${() => setTalking(false)}/></div>`}
    ${!!v.ideas.length && !text && !talking && !adding && html`<div class="ideas" role="group" aria-label=${w('Ideas')}>${v.ideas.map((idea) => html`<button key=${idea} disabled=${v.thinking} onClick=${() => ask(post('chat', { as: v.me.id, text: idea }))}>${idea}</button>`)}</div>`}
    ${!!v.homes.length && !talking && !adding && html`<form class="bottom" onSubmit=${(e) => { e.preventDefault(); if (text.trim()) { ask(post('chat', { as: v.me.id, text })); setText(''); } }}>
      <input aria-label=${w('Ask Aarohi')} onFocus=${() => listening(true)} onBlur=${() => listening(false)} placeholder=${v.replyTo ? w('Reply to {name}', { name: v.replyTo }) : w('Ask Aarohi')} value=${text} onInput=${(e) => setText(e.target.value)}/>
      ${text.trim() ? html`<button class="main">${w('Send')}</button>` : html`<button type="button" class="mic" aria-label=${w('Add a link or a file')} onClick=${() => setAdding(true)}><${Clip}/></button><button type="button" class="main mic" aria-label=${w('Speak')} onClick=${() => setTalking(true)}><${Mic}/></button><button type="button" onClick=${() => ask(post('next', { as: v.me.id }))}>${w('What’s next?')}</button>`}
    </form>`}`;
}

function AddPerson({ v, home, relations, done, ask }) {
  const w = useWords();
  const categories = [...new Set(Object.values(relations).map((r) => r.category))];
  const [category, setCategory] = useState(categories[0]);
  const [type, setType] = useState('');
  const taken = home.members.filter((m) => m.status !== 'declined').map((m) => m.id);
  return html`<div class="card"><h3>${w('Add someone')}</h3>
    <b>${w('Category')}</b><div class="pick">${categories.map((c) => html`<button aria-pressed=${c === category} onClick=${() => { setCategory(c); setType(''); }}>${w(c)}</button>`)}</div>
    <b>${w('Relationship')}</b><div class="pick">${Object.entries(relations).filter(([, r]) => r.category === category).map(([t]) => html`<button aria-pressed=${t === type} onClick=${() => setType(t)}>${w(t)}</button>`)}</div>
    ${type && html`<b>${w('Choose a contact')}</b>${v.contacts.filter((c) => !taken.includes(c.id)).map((c) => html`<div class="person" key=${c.id}><span class="face">${c.name[0]}</span><div>${c.name}<br/><small>+91 ${c.phone}</small></div>
      <button class="main" aria-label=${w('Invite {name}', { name: c.name })} onClick=${() => ask(post('invite', { as: v.me.id, home: home.id, to: c.id, type })).then((ok) => ok && done())}>${w('Invite')}</button></div>`)}`}
    <button class="plain" onClick=${done}>${w('Cancel')}</button></div>`;
}

const OFTEN = { 0: 'No goal', 1: 'Once a week', 2: '2 times a week', 3: '3 times a week', 7: 'Every day' };
function CallNumber({ v, g }) {
  const w = useWords();
  const [open, setOpen] = useState(false);
  if (open) return html`<${NumberForm} me=${v.me.id} to=${g.to} name=${g.name} saved=${() => setOpen(false)} cancel=${() => setOpen(false)}/>`;
  const n = numbers.get(v.me.id, g.to);
  return html`<button class="plain number" onClick=${() => setOpen(true)}>${n ? w('Real calls go to {number}. Change', { number: n }) : w('Add {name}’s number for real calls', { name: g.name })}</button>`;
}
/** The point of the app: are they really calling more? */
function Goals({ v, ask, go }) {
  const w = useWords();
  const when = (g) => (g.ago === null ? w('No calls yet') : g.ago === 0 ? w('Last call: today') : g.ago === 1 ? w('Last call: yesterday') : w('Last call: {n} days ago', { n: g.ago }));
  return html`<section class="card goals"><h2>${w('Call family more')}</h2><small>${w('Aarohi suggests a call when you fall behind. She never calls by herself.')}${GUEST ? '' : ` ${w('Without a phone number, calls are pretend.')}`}</small>
    ${v.goals.map((g) => html`<div class="goal" key=${g.to}><div><b>${g.name}</b><br/><small>${when(g)}</small></div>
      <select aria-label=${w('How often to call {name}', { name: g.name })} value=${g.target} onChange=${(e) => ask(post('goal', { as: v.me.id, to: g.to, target: Number(e.target.value) }))}>${Object.entries(OFTEN).map(([n, label]) => html`<option value=${n}>${w(label)}</option>`)}</select>
      ${!!g.target && html`<div class="bar" role="progressbar" aria-label=${w('Calls with {name}', { name: g.name })} aria-valuemin="0" aria-valuemax=${g.target} aria-valuenow=${Math.min(g.done, g.target)}><i style=${`width:${Math.min(1, g.done / g.target) * 100}%`}></i></div>
        <small>${g.done >= g.target ? w('Goal reached: {done} of {target} in the last 7 days', g) : w('{done} of {target} in the last 7 days', g)}</small>`}
      <button class=${g.target && g.done < g.target ? 'main' : ''} onClick=${() => ask(post('contact', { as: v.me.id, to: g.to })).then((ok) => ok && go('Aarohi'))}>${w('Reach {name}', { name: g.name })}</button><${CallNumber} v=${v} g=${g}/></div>`)}</section>`;
}

/** What she did, and what she may do. Behind her picture. */
function Activity({ v, back }) {
  const w = useWords();
  const day = w.day;
  return html`<div class="body activity"><button class="plain back" onClick=${back}>${w('Back to chat')}</button>
    <h2>${w('What Aarohi did')}</h2><small>${w('Only you can see this. Each label is the Sarvam model that did the work.')}</small>
    ${!v.activity.length && html`<p>${w('Nothing yet.')}</p>`}
    <ul>${v.activity.map((a, i) => html`${a.day !== v.activity[i - 1]?.day && html`<li class="day">${day(a.day)}</li>`}<li>${w.any(a.text)}${a.by && html`<span class="by">${a.by.map((b) => html`<i>${b}</i>`)}</span>`}</li>`)}</ul>
    <h2>${w('What she may do')}</h2>
    <dl class="may"><dt>${w('By herself')}</dt><dd>${w('Read replies, ask a follow-up, save the main points, watch for danger, and remind you')}</dd>
      <dt>${w('Only after your yes')}</dt><dd>${w('Start a conversation, send a message, link or file, and carry out steps of a plan')}</dd>
      <dt>${w('Never')}</dt><dd>${w('Place a call, book or pay, or show your Vault to someone you haven’t chosen')}</dd></dl></div>`;
}

function Family({ v, relations, away, inviteOut, ask, go }) {
  const w = useWords();
  const day = w.day;
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(null);
  const [editing, setEditing] = useState(null);
  const [another, setAnother] = useState(false);
  return html`<div class="body">
    ${!!v.goals.length && html`<${Goals} v=${v} ask=${ask} go=${go}/>`}
    ${v.homes.map((h) => html`<h2 key=${h.id}>${h.name}</h2>
      ${h.members.map((m) => html`<div class="card" key=${m.id}><div class="person"><span class="face">${m.name[0]}</span>
        <div><b>${m.id === v.me.id ? w('You') : m.name}</b><br/><small>${m.status === 'accepted' ? [m.relation && w(m.relation), m.birthday ? w('birthday {date}', { date: day(m.birthday) }) : m.id !== v.me.id && w('birthday not added yet'), m.anniversary && w('anniversary {date}', { date: day(m.anniversary) })].filter(Boolean).join(', ') : `${w(m.relation ?? '')}, ${w(m.status === 'invited' ? 'waiting for an answer' : 'said no')}`}</small></div>
        </div>
        ${!GUEST && m.id !== v.me.id && m.status !== 'declined' && (away.includes(m.id) ? html`<small>${w('On their own phone now')}</small>` : html`<button onClick=${() => inviteOut(m.id)}>${w('Invite {name} on their own phone', { name: m.name.split(' ')[0] })}</button>`)}
        ${m.id === v.me.id && (editing === m.id ? html`<${DetailsForm} member=${m} submit=${(f) => post('details', { as: v.me.id, ...f }).then(() => setEditing(null))} skip=${() => setEditing(null)}/>` : html`<button class="plain" onClick=${() => setEditing(m.id)}>${w('Edit my dates')}</button>`)}
      </div>`)}
      ${GUEST ? '' : adding === h.id ? html`<${AddPerson} v=${v} home=${h} relations=${relations} ask=${ask} done=${() => setAdding(null)}/>` : html`<button class="main" onClick=${() => setAdding(h.id)}>${w('Add someone')}</button>`}`)}
    ${GUEST ? '' : !v.homes.length || another ? html`<form class="card" onSubmit=${(e) => { e.preventDefault(); ask(post('createHome', { as: v.me.id, name })).then((ok) => { if (ok) { setName(''); setAnother(false); } }); }}>
      <h2>${w('Create a home')}</h2><label>${w('Name')}<input value=${name} placeholder=${w('Sharmas')} onInput=${(e) => setName(e.target.value)}/></label><button class="main">${w('Create home')}</button></form>`
      : html`<button class="plain" onClick=${() => setAnother(true)}>${w('Create another home')}</button>`}
  </div>`;
}

function Notes({ v, ask }) {
  const w = useWords();
  const day = w.day;
  const about = Object.groupBy(v.memories, (m) => m.name);
  return html`<div class="body"><h2>${w('Notes')}</h2><small>${w('What Aarohi remembers for you. Only you can see this.')}</small>
    ${!v.memories.length && html`<p>${w('Nothing yet. I save the main points when someone replies to you.')}</p>`}
    ${Object.entries(about).map(([name, list]) => html`<div class="card" key=${name}><h3>${name === 'You' ? w('You') : name}</h3>
      ${list.map((m) => html`<div class="person" key=${m.id}><div>${m.text}<br/><small>${m.text.includes(m.source) ? '' : `“${m.source}”, `}${w('saved {date}', { date: day(m.day) })}${m.due ? html`<br/><b>${w('Reminder: {date}', { date: day(m.due) })}</b>` : ''}${m.todo ? html`<br/><b>${w(m.todo === 'open' ? 'To do' : 'Done')}</b>` : ''}</small></div><button class="plain" aria-label=${`${w('Forget')}: ${m.text}`} onClick=${() => ask(post('forget', { as: v.me.id, id: m.id }))}>${w('Forget')}</button></div>`)}</div>`)}
  </div>`;
}

function Tracks({ v, ask, use, repeats, listening }) {
  const w = useWords();
  const day = w.day;
  const people = [...new Map(v.homes.flatMap((h) => h.members).filter((m) => m.status === 'accepted' && m.id !== v.me.id).map((m) => [m.id, m])).values()];
  const [mode, setMode] = useState('list');
  const [f, setF] = useState(null);
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  const blank = { who: '', name: '', question: '', date: v.today, repeat: 'once' };
  const top = useRef(null);
  useEffect(() => { if (top.current) top.current.scrollTop = 0; }, [mode]);
  async function read({ text }) {
    if (!text) throw new Error(w('I couldn’t make out any words. Type them instead.'));
    const res = await fetch(`${API}/draft-track`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ as: v.me.id, text }) });
    const draft = await res.json();
    if (!res.ok) throw new Error(draft.error);
    setF({ ...blank, ...draft }); setMode('form');
  }
  return html`<div class="body" ref=${top}><h2>${w('Tracks')}</h2>
    ${mode === 'list' && html`<p>${w('Tell me what to remind you about, and when.')}</p>
      <button class="main speak" onClick=${() => setMode('voice')}><${Mic}/>${w('Record a reminder')}</button><button class="plain" onClick=${() => { setF(blank); setMode('form'); }}>${w('Type it instead')}</button>
      <h3>${w('Coming up')}</h3>
      ${!v.upcoming.length && html`<p>${w('No reminders yet.')}</p>`}
      ${v.upcoming.map((u) => html`<div class="card track" key=${u.id}><div class="when"><b>${day(u.date, { day: 'numeric' })}</b>${day(u.date, { month: 'short' })}</div><div><b>${u.text}</b><br/><small>${day(u.date, { weekday: 'long' })}, ${w(u.repeat)}</small>
        ${u.kind !== 'family' && html`<div class="row"><input class="grow" type="date" aria-label=${`${w('Date')}: ${u.text}`} min=${v.today} value=${u.date} onChange=${(e) => e.target.value && ask(post('moveReminder', { as: v.me.id, id: u.id, date: e.target.value }))}/>
          <button class="plain" aria-label=${`${w(u.kind === 'todo' ? 'Done' : 'Remove')}: ${u.text}`} onClick=${() => ask(post({ track: 'removeTrack', todo: 'finishTodo' }[u.kind] ?? 'forget', { as: v.me.id, id: u.id }))}>${w(u.kind === 'todo' ? 'Done' : 'Remove')}</button></div>`}</div></div>`)}`}
    ${mode === 'voice' && html`<p>${w('For example: “Papa se roz ghar ke construction ke baare mein poochna”.')}</p>
      <${Composer} voice listening=${listening} use=${use} action="Next" sample=${w('Papa se roz ghar ke construction ke baare mein poochna')} submit=${read} cancel=${() => setMode('list')}/>`}
    ${mode === 'form' && html`<p>${w('Check the details before saving.')}</p><form class="card" onSubmit=${(e) => { e.preventDefault(); ask(post('addTrack', { as: v.me.id, ...f })).then((ok) => ok && setMode('list')); }}>
      <label>${w('What about?')}<input ...${field('name')} placeholder=${w('construction of my home')}/></label>
      <label>${w('Ask someone?')}<select ...${field('who')}><option value="">${w('No, just remind me')}</option>${people.map((p) => html`<option value=${p.id}>${p.name}${p.relation ? ` (${w(p.relation)})` : ''}</option>`)}</select></label>
      <label>${w('Date')}<input type="date" min=${v.today} ...${field('date')}/></label>
      <label>${w('Repeat')}<select ...${field('repeat')}>${Object.entries(repeats).map(([id, t]) => html`<option value=${id}>${w(t)[0].toUpperCase() + w(t).slice(1)}</option>`)}</select></label>
      ${f.who && html`<label>${w('The question (optional)')}<input ...${field('question')} placeholder=${w('Ghar ka kaam kahan tak pahuncha?')}/></label>`}
      <div class="row"><button class="main grow">${w('Save reminder')}</button><button type="button" class="plain" onClick=${() => setMode('list')}>${w('Cancel')}</button></div></form>`}
  </div>`;
}

const SAMPLE = `SAMPLE DOCUMENT, NOT A REAL POLICY
Life Insurance Policy
Insurer: LIC
Policy number: 000-SAMPLE-4417
Policy holder: Suresh Sharma
Nominee: Seema Sharma
Agent: R. K. Gupta, Rohini branch`;
const EMPTY = { group: 'bank', name: '', institution: '', reference: '', nominee: '', where: '', contact: '', note: '' };

function Entries({ entries, groups, labels, who, edit, remove }) {
  const w = useWords();
  return Object.entries(groups).map(([group, title]) => [title, entries.filter((e) => e.group === group)]).filter(([, list]) => list.length).map(([title, list]) => html`<div class="card" key=${title}><h3>${title}</h3>
    ${list.map((e) => html`<div class="entry" key=${e.id}>${e.name && html`<b>${e.name}${e.institution ? `, ${e.institution}` : ''}</b>`}
      ${e.kind === 'instruction' ? html`<p>“${e.note}”</p>` : html`<dl>${['reference', 'nominee', 'where', 'contact', 'note'].filter((f) => e[f]).map((f) => html`<dt>${labels[f]}</dt><dd>${e[f]}</dd>`)}</dl>`}
      ${e.file ? html`<a class="link" href=${`${API}/file/${e.file.id}?as=${who}`}>${e.file.name}</a>` : e.hasFile && html`<small>${w('There is a document. Ask for access to open it.')}</small>`}
      ${!!e.missing?.length && html`<p class="missing">${w('Missing: {list}', { list: e.missing.map((f) => labels[f].toLowerCase()).join(', ') })}</p>`}
      ${edit && html`<div class="row"><button class="plain" aria-label=${`${w('Edit')}: ${e.name || e.note}`} onClick=${() => edit(e)}>${w(e.missing?.length ? 'Fill in' : 'Edit')}</button><button class="plain" aria-label=${`${w('Remove')}: ${e.name || e.note}`} onClick=${() => confirm(w('Remove “{name}” from your Vault?', { name: e.name || e.note })) && remove(e)}>${w('Remove')}</button></div>`}
    </div>`)}</div>`);
}

function VaultForm({ start, groups, labels, submit, cancel }) {
  const w = useWords();
  const [f, setF] = useState(start);
  const [error, setError] = useState('');
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  const note = f.kind === 'instruction';
  return html`<form class="card" onSubmit=${(e) => { e.preventDefault(); submit(f).catch((x) => setError(x.message)); }}>
    ${f.read && html`<p><b>${w('Please check this before saving.')}</b> ${w('I may have misread something.')}</p>`}
    ${note ? html`<label>${w('Instruction')}<textarea ...${field('note')} placeholder=${w('Contact my CA for tax matters.')}></textarea></label>` : html`
      <label>${labels.name}<input ...${field('name')} placeholder=${w('Savings account')}/></label>
      <label>${w('Group')}<select ...${field('group')}>${Object.entries(groups).map(([id, t]) => html`<option value=${id}>${t}</option>`)}</select></label>
      ${['institution', 'reference', 'nominee', 'where', 'contact'].map((k) => html`<label>${labels[k]}<input ...${field(k)} placeholder=${w({ where: 'Bank locker', contact: 'Name and phone number' }[k] ?? '')}/></label>`)}
      <label>${labels.note} ${w('(optional)')}<textarea ...${field('note')}></textarea></label>
      <small>${w('No passwords or PINs. For bank accounts I keep only the last 4 digits.')}</small>`}
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow">${w('Save')}</button><button type="button" class="plain" onClick=${() => cancel(f)}>${w('Cancel')}</button></div></form>`;
}

function ShareVault({ v, person, groups, submit, cancel }) {
  const w = useWords();
  const old = v.vault.contacts.find((c) => c.id === person.id);
  const [chosen, setChosen] = useState(old?.groups ?? []);
  const [files, setFiles] = useState(old?.files ?? false);
  const [error, setError] = useState('');
  const seen = v.vault.entries.filter((e) => chosen.includes(e.group));
  return html`<form class="card checks" onSubmit=${(e) => { e.preventDefault(); submit({ to: person.id, groups: chosen, files }).catch((x) => setError(x.message)); }}>
    <h3>${w('What can {name} see?', { name: person.name.split(' ')[0] })}</h3>
    ${Object.entries(groups).map(([id, t]) => html`<label><input type="checkbox" checked=${chosen.includes(id)} onChange=${(e) => setChosen(e.target.checked ? [...chosen, id] : chosen.filter((g) => g !== id))}/>${t} (${v.vault.entries.filter((e) => e.group === id).length})</label>`)}
    <label><input type="checkbox" checked=${files} onChange=${(e) => setFiles(e.target.checked)}/>${w('Can also open the documents')}</label>
    <p><b>${w(seen.length ? 'They will see:' : 'They will see nothing yet.')}</b> ${seen.map((e) => e.name || `“${e.note}”`).join(', ')}</p>
    <small>${w('Anything you add to these groups later is included too. You can take this back at any time.')}</small>
    ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
    <div class="row"><button class="main grow">${w(old ? 'Save access' : 'Share')}</button><button type="button" class="plain" onClick=${cancel}>${w('Cancel')}</button></div></form>`;
}

/** The Legacy Vault: important records, who may see them, and who did. */
function Vault({ v, ask, state, listening }) {
  const w = useWords();
  const day = w.day;
  const [mode, setMode] = useState('home');
  const [form, setForm] = useState(null);
  const [person, setPerson] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const top = useRef(null);
  const { vault } = v;
  const inWords = (names) => Object.fromEntries(Object.entries(names).map(([id, name]) => [id, w(name)]));
  const [groups, labels] = [inWords(state.vaultGroups), inWords(state.vaultLabels)];
  const as = { as: v.me.id };
  const family = [...new Map(v.homes.flatMap((h) => h.members).filter((m) => m.status === 'accepted' && m.id !== v.me.id).map((m) => [m.id, m])).values()];
  const go = (m) => { setError(''); setMode(m); };
  useEffect(() => { if (top.current) top.current.scrollTop = 0; }, [mode]);
  const draft = async (body) => {
    const res = await fetch(`${API}/vault-draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...as, ...body }) });
    const reply = await res.json();
    if (!res.ok) throw new Error(reply.error);
    return reply;
  };
  async function upload(file, read) {
    if (!file) return;
    setBusy(true); setError('');
    let id;
    try {
      const res = await fetch(`${API}/file?as=${v.me.id}&name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
      const reply = await res.json();
      if (!res.ok) throw new Error(reply.error);
      id = reply.id;
      const found = read ? await draft({ file: id }) : { ...EMPTY, name: file.name.replace(/\.\w+$/, ''), group: 'other' };
      setForm({ ...EMPTY, ...found, file: id, read }); setMode('form');
    } catch (e) {
      if (id) post('vaultDrop', { ...as, file: id }).catch(() => {});
      setError(e.message);
    }
    setBusy(false);
  }
  const [readIt, setReadIt] = useState(true);
  const back = html`<button class="plain back" onClick=${() => go('home')}>${w('Back')}</button>`;
  const shared = vault.shared.find((s) => s.id === person && s.entries);
  if (mode === 'shared') return html`<div class="body" ref=${top}><button class="plain back" onClick=${() => { ask(post('vaultClose', { ...as, owner: person })); go('home'); }}>${w('Close')}</button>
    ${shared ? html`<h2>${w('{name}’s Legacy Summary', { name: shared.name })}</h2><p class="overview">${shared.overview}</p><${Entries} entries=${shared.entries} groups=${groups} labels=${labels} who=${v.me.id}/><small>${w('Only what {name} chose to share. It is a guide, not a will or legal advice. {name} can see when you open it.', { name: shared.name })}</small>` : html`<p>${w('This is no longer shared with you.')}</p>`}</div>`;
  return html`<div class="body" ref=${top}>
    ${mode === 'home' && html`<h2>${w('Vault')}</h2><p>${w('What your family would need to know: what you have, where it is, and whom to contact.')}</p>
      ${vault.shared.map((s) => html`<div class="card" key=${s.id}><div class="person"><span class="face">${s.name[0]}</span><div><b>${w('{name}’s Legacy Summary', { name: s.name })}</b><br/><small>${w('Shared with you')}</small></div><button class="main" aria-label=${`${w('Open')}: ${s.name}`} onClick=${() => ask(post('vaultOpen', { ...as, owner: s.id })).then((ok) => { if (ok) { setPerson(s.id); go('shared'); } })}>${w('Open')}</button></div></div>`)}
      <button class="main" onClick=${() => go('add')}>${w('Add something')}</button>
      ${!!vault.entries.length && html`<button onClick=${() => { ask(post('vaultSummary', as)); go('summary'); }}>${w('Generate Legacy Summary')}</button>`}
      <${Entries} entries=${vault.entries} groups=${groups} labels=${labels} who=${v.me.id} edit=${(e) => { setForm(e); go('form'); }} remove=${(e) => ask(post('vaultRemove', { ...as, id: e.id }))}/>
      <h3>${w('Legacy contacts')}</h3>
      ${!family.length && html`<p>${w('Add your family in the Family tab first.')}</p>`}
      ${family.map((m) => { const c = vault.contacts.find((x) => x.id === m.id); return html`<div class="card" key=${m.id}><div class="person"><span class="face">${m.name[0]}</span><div><b>${m.name}</b><br/><small>${c ? w(c.files ? 'Can see {list}, and open documents' : 'Can see {list}', { list: c.groups.map((g) => groups[g].toLowerCase()).join(', ') }) : w('Can’t see anything')}</small></div></div>
        <div class="row"><button class=${c ? '' : 'main'} aria-label=${`${w(c ? 'Change' : 'Give access')}: ${m.name}`} onClick=${() => { setPerson(m.id); go('share'); }}>${w(c ? 'Change' : 'Give access')}</button>${c && html`<button class="plain" aria-label=${`${w('Remove access')}: ${m.name}`} onClick=${() => ask(post('vaultRevoke', { ...as, to: m.id }))}>${w('Remove access')}</button>`}</div></div>`; })}
      ${!!vault.history.length && html`<details><summary>${w('History')}</summary>${vault.history.map((h) => html`<p>${w.any(h.text)}<br/><small>${day(h.day)}, ${h.time}</small></p>`)}</details>`}`}
    ${mode === 'add' && html`${back}<h2>${w('Add something')}</h2>
      <div class="card"><h3>${w('A document')}</h3>${busy ? html`<p role="status">${w('Reading it…')}</p>` : html`<div class="checks"><label><input type="checkbox" checked=${readIt} onChange=${(e) => setReadIt(e.target.checked)}/>${w('Let Aarohi read it and fill in the details')}</label></div>
        <small>${w('To be read, it goes to Sarvam, which can keep it for up to 8 days. Untick this to only store it. This is a demo, so please don’t add real papers.')}</small>
        <label>${w('Photo, PDF or Word file')}<input type="file" accept=${state.fileTypes} onChange=${(e) => upload(e.target.files[0], readIt)}/></label>
        <button onClick=${() => upload(new File([SAMPLE], 'Sample life insurance policy.txt'), true)}>${w('Use a sample policy')}</button>`}</div>
      ${error && html`<p class="error" role="alert">${w.any(error)}</p>`}
      <button class="main speak" disabled=${busy} onClick=${() => go('tell')}><${Mic}/>${w('Tell me about it')}</button>
      <button disabled=${busy} onClick=${() => { setForm(EMPTY); go('form'); }}>${w('Type the details')}</button>
      <button disabled=${busy} onClick=${() => { setForm({ ...EMPTY, kind: 'instruction', group: '' }); go('form'); }}>${w('Add an instruction')}</button>`}
    ${mode === 'tell' && html`${back}<h2>${w('Tell me about it')}</h2><p>${w('For example: “My life insurance policy is with LIC. The papers are in the bank locker.”')}</p>
      <${Composer} voice listening=${listening} use=${state.use} action="Next" sample=${w('My life insurance policy is with LIC. The papers are in the bank locker.')} submit=${async ({ text }) => { if (!text) throw new Error(w('I couldn’t make out any words. Type them instead.')); setForm({ ...EMPTY, ...(await draft({ text })), read: true }); go('form'); }} cancel=${() => go('add')}/>`}
    ${mode === 'form' && html`<h2>${w(form.kind === 'instruction' ? 'Instruction' : 'Details')}</h2><${VaultForm} start=${form} groups=${groups} labels=${labels} submit=${({ read, missing, file, ...f }) => post('vaultSave', { ...as, ...f, ...(typeof file === 'string' ? { file } : {}) }).then(() => go('home'))}
      cancel=${(f) => { if (typeof f.file === 'string') post('vaultDrop', { ...as, file: f.file }).catch(() => {}); go('home'); }}/>`}
    ${mode === 'share' && html`<h2>${w('Legacy contact')}</h2><${ShareVault} v=${v} person=${family.find((m) => m.id === person)} groups=${groups} submit=${(x) => post('vaultShare', { ...as, ...x }).then(() => go('home'))} cancel=${() => go('home')}/>`}
    ${mode === 'summary' && html`${back}<h2>${w('Your Legacy Summary')}</h2><p class="overview">${vault.overview}</p><${Entries} entries=${vault.entries} groups=${groups} labels=${labels} who=${v.me.id}/>
      <small>${w('Only you can see this until you give someone access. It is a guide, not a will or legal advice.')}</small>
      ${family.map((m) => html`<button key=${m.id} class="main" onClick=${() => { setPerson(m.id); go('share'); }}>${w('Share with {name}', { name: m.name.split(' ')[0] })}</button>`)}`}
  </div>`;
}

function Login({ ask }) {
  const [f, setF] = useState({ name: 'Madhav', phone: '98000 00001', code: '' });
  const [sent, setSent] = useState(false);
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  return html`<form class="body welcome" onSubmit=${(e) => { e.preventDefault(); if (!sent) setSent(true); else ask(post('login', f)); }}>
    <${Aarohi} mood="happy"/><h2>Hello, I’m Aarohi</h2><p>I remember your family’s dates, ask how everyone is, and bring you their replies.</p>
    <label>Your name<input ...${field('name')}/></label><label>Phone number<input inputmode="tel" ...${field('phone')}/></label>
    ${sent && html`<label>Code (the demo code is 123456)<input inputmode="numeric" ...${field('code')}/></label>`}
    <button class="main">${sent ? 'Log in' : 'Send code'}</button></form>`;
}

function Phone({ v, two, state: all, ask, inviteOut }) {
  const w = wordsFor(v.me.lang);
  const state = { ...all, use: { ...all.use, as: v.me.id, locale: v.locale, away: all.away } };
  const [tab, setTab] = useState('Aarohi');
  const [listening, setListening] = useState(false);
  const [playing, setPlaying] = useState(null);
  useEffect(() => stop, []);
  const talk = (item) => {
    if (playing === item.id) return stop();
    play(item, v.me.id, state.use, () => setPlaying(null));
    setPlaying(item.id);
  };
  const speaking = v.feed.find((i) => i.id === playing)?.from === 'butler';
  const mood = listening ? 'listen' : speaking ? 'talk' : v.thinking ? 'think' : v.feed.slice(-4).findLast((i) => i.mood)?.mood ?? '';
  const as = { as: v.me.id };
  return html`<${Lang.Provider} value=${v.me.lang}><div class=${`phone ${two ? 'two' : ''}`} lang=${LOCALE(v.me.lang)}>
    ${!v.me.loggedIn ? html`<${Login} ask=${ask}/>` : html`
      <div class="head"><button class="who-am-i" aria-expanded=${tab === 'Activity'} aria-label=${`${state.helper}, ${w('{name}’s assistant', { name: v.me.name.split(' ')[0] })}. ${w.any(v.status)}. ${w('See activity')}`} onClick=${() => setTab(tab === 'Activity' ? 'Aarohi' : 'Activity')}><${Aarohi} mood=${mood}/>
        <span><b>${state.helper}</b><span>${w('{name}’s assistant', { name: v.me.name.split(' ')[0] })}</span><small class=${v.busy ? 'busy' : ''}>${w.any(v.status)}</small><u>${w('See activity')}</u></span></button>
        <select class="lang" aria-label=${w('Aarohi’s language')} value=${v.me.lang} onChange=${(e) => ask(post('lang', { ...as, lang: e.target.value }))}>${Object.entries(state.languages[v.me.lang] ? state.languages : { ...state.languages, [v.me.lang]: v.me.lang }).map(([id, name]) => html`<option value=${id}>${name}</option>`)}</select></div>
      ${v.invitations.map((i) => html`<div class="body" style="flex:none" key=${i.id}><div class="card"><h3>${w('{name} invites you to {home}', { name: i.by, home: i.name })}</h3>
        <small>${w('Aarohi will pass on questions from people in this home. What you send, and the main points from it, including about your health, go to the person who asked. You can always say no.')}</small>
        <div class="row"><button class="main grow" onClick=${() => ask(post('respond', { ...as, home: i.id, accept: true }))}>${w('Accept')}</button><button onClick=${() => ask(post('respond', { ...as, home: i.id, accept: false }))}>${w('No thanks')}</button></div></div></div>`)}
      ${tab === 'Aarohi' && html`<${Chat} v=${v} types=${state.fileTypes} use=${state.use} ask=${ask} talk=${talk} playing=${playing} listening=${setListening}/>`}
      ${tab === 'Activity' && html`<${Activity} v=${v} back=${() => setTab('Aarohi')}/>`}
      ${tab === 'Family' && html`<${Family} v=${v} relations=${state.relations} away=${state.away} inviteOut=${inviteOut} ask=${ask} go=${setTab}/>`}
      ${tab === 'Notes' && html`<${Notes} v=${v} ask=${ask}/>`}
      ${tab === 'Tracks' && html`<${Tracks} v=${v} ask=${ask} use=${state.use} repeats=${state.repeats} listening=${setListening}/>`}
      ${tab === 'Vault' && html`<${Vault} v=${v} ask=${ask} state=${state} listening=${setListening}/>`}
      <nav class="tabs">${['Aarohi', 'Family', 'Notes', 'Tracks', 'Vault'].map((t) => html`<button aria-current=${t === tab ? 'page' : null} onClick=${() => setTab(t)}>${w(t)}</button>`)}</nav>`}
    ${v.call && html`<div class="calling"><span class="face">${v.call.name[0]}</span><h2>${v.call.name}</h2>
      <p>${w(v.call.state === 'connected' ? 'On the call (pretend: there is no sound)' : v.call.mine ? 'Calling…' : 'is calling you')}</p>
      <div class="row">${v.call.state === 'ringing' && !v.call.mine && html`<button onClick=${() => ask(post('call', { ...as, do: 'accept' }))}>${w('Answer')}</button>`}
      <button class="end" onClick=${() => ask(post('call', { ...as, do: 'end' }))}>${w(v.call.state === 'ringing' && !v.call.mine ? 'Decline' : 'End call')}</button></div></div>`}
  </div><//>`;
}

const STORY = {
1: [
  ['login', 'Madhav logs in'], ['invite', 'Adds Papa and Mummy', 'In the Family tab. Or press Skip setup.'], ['accept', 'They accept', 'Pick each person above the right phone.'],
  ['checkin', 'Aarohi offers to ask about Papa’s day', 'On Madhav’s phone, press “Yes, please ask”.'], ['reply', 'Papa answers', 'Try: doctor ne operation ka bola hai, hospital dekhna padega.'], ['summary', 'The main points are saved as notes'],
  ['todo', 'Aarohi brings up what still has to be done'], ['read', 'Madhav adds a link or a screenshot of hospitals', 'Try en.wikipedia.org/wiki/Category:Hospitals_in_Delhi, or a screenshot.'],
  ['shared', 'He approves, and Papa gets the top 3'], ['chosen', 'Papa picks one'], ['nextDay', 'Next day', 'Press the button at the top.'],
],
2: [
  ['login', 'Madhav logs in'], ['invite', 'Adds Priya', 'In the Family tab. Or press Skip setup.'], ['accept', 'She accepts', 'On the right phone.'],
  ['soon', 'Aarohi remembers their anniversary is tomorrow', 'If you set it up yourself, each adds the date.'], ['reply', 'Priya says how she’d like to celebrate', 'Try: Bahar dinner karte hain, koi achha restaurant dekhna padega.'],
  ['todo', 'Aarohi tells Madhav what to do'], ['read', 'Madhav adds a restaurant link', 'Try zomato.com/ncr/dine-out, or a screenshot.'], ['shared', 'He approves, and Priya gets the top 3'], ['chosen', 'She picks one'],
  ['checkin', 'Madhav asks about her day', 'Close his cards, or press What’s next. Priya can say: Office mein bahut kaam tha, thak gayi hoon.'], ['nextDay', 'Next day', 'Press the button at the top.'], ['event', 'Aarohi reminds him to wish her himself'],
],
3: [
  ['login', 'Madhav logs in'], ['invite', 'Adds his friend Rohit', 'In the Family tab. Or press Skip setup.'], ['accept', 'Rohit accepts', 'On the right phone.'],
  ['event', 'Aarohi remembers Rohit’s birthday is today', 'If you set it up yourself, Rohit adds the date.'], ['wished', 'Madhav sends a wish', 'In his own voice, or let Aarohi do it.'],
  ['reply', 'Rohit answers in Punjabi', 'Press the microphone on his phone, then the sample answer button.'], ['invited', 'Aarohi spots a party invitation'], ['rsvp', 'Madhav answers it'],
  ['nextDay', 'Next day', 'Press the button at the top.'], ['reminder', 'Aarohi reminds him about the party'],
],
};

const VAULT_STORY = [
  ['vaultAdd', 'Papa adds something important', 'In the Vault tab on his phone. There’s a sample policy to try.'], ['vaultNote', 'Adds an instruction', 'Try: Contact my CA for tax matters.'],
  ['vaultSummary', 'Aarohi puts together the Legacy Summary'], ['vaultShare', 'Papa chooses what Madhav can see'], ['vaultOpen', 'Madhav opens it', 'In the Vault tab on his phone.'],
];
const GOAL_STORY = [
  ['goalSet', 'Choose how often to call', 'In the Family tab. Then press Reach, and Call.'], ['called', 'Call, and answer on the other phone'], ['goalNudge', 'Aarohi suggests a call when you fall behind'],
];
const GUEST_STORY = [
  ['guestLink', 'Make a private link for them', 'Press “Invite” above the right phone, then send the link.'], ['guestJoined', 'They open it on their own phone and join'],
];
const AGENT_STORY = [
  ['agent', 'Tell her what to plan', 'Type “Papa ke operation ki tayyari karni hai”, or “Priya ke liye dinner plan karo”.'], ['approved', 'Say yes to a step', 'Nothing is sent or saved without it.'], ['agentDone', 'She finishes and says what is left'],
];
const Lines = ({ steps, done, now }) => html`<ol>${steps.map(([id, text]) => html`<li class=${done.includes(id) ? 'done' : id === now ? 'now' : ''}>${text}</li>`)}</ol>`;
/** Only what to do now, and what comes after it. The rest is one press away. */
function Story({ steps, done }) {
  const at = steps.findIndex(([id]) => !done.includes(id));
  const [now, text, hint] = steps[at] ?? [];
  const passed = steps.filter(([id]) => done.includes(id)).length;
  const next = at < 0 ? [] : steps.slice(at + 1).filter(([id]) => !done.includes(id)).slice(0, 2);
  return html`<section class="story"><div class="count"><h2>The story</h2><span>${passed} of ${steps.length}</span></div>
    <div class="bar" role="progressbar" aria-label="Story progress" aria-valuemin="0" aria-valuemax=${steps.length} aria-valuenow=${passed}><i style=${`width:${(passed / steps.length) * 100}%`}></i></div>
    <div class="step" aria-live="polite">${now ? html`<small>Now</small><b>${text}</b>${hint && html`<p>${hint}</p>`}` : html`<b>That’s the whole story</b><p>Press Start over, or try another demo.</p>`}</div>
    ${!!next.length && html`<div class="next"><small>Up next</small>${next.map(([id, t]) => html`<p key=${id}>${t}</p>`)}</div>`}
    <details><summary>See all steps</summary><${Lines} steps=${steps} done=${done} now=${now}/></details></section>`;
}
function More({ title, steps, done }) {
  const now = steps.find(([id]) => !done.includes(id));
  return html`<details><summary>${title}</summary>${now?.[2] && html`<p class="hint">${now[2]}</p>`}<${Lines} steps=${steps} done=${done} now=${now?.[0]}/></details>`;
}

/** Makes a private link for someone's own phone. Sending it is up to the person. */
function InviteOut({ state, to, close }) {
  const them = state.people.find((p) => p.id === to);
  const [f, setF] = useState({ mine: state.views.madhav.me.name.split(' ')[0], theirs: them.name, lang: state.views[to]?.me.lang ?? 'hi' });
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  const message = `Hi ${f.theirs}, this is ${f.mine}. Please open this on your phone to talk with Aarohi, our family assistant: ${url}`;
  async function make(e) {
    e.preventDefault(); setNote('');
    try {
      const res = await fetch(`${API}/guest-link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, ...f }) });
      const reply = await res.json();
      if (!res.ok) throw new Error(reply.error);
      setUrl(`${location.origin}/guest/#${reply.token}`);
    } catch (x) { setNote(x.message); }
  }
  return html`<dialog class="invite" ref=${box} onClose=${close} aria-label=${`Invite ${them.name}`}>
    ${!url ? html`<form onSubmit=${make}><h2>Invite ${them.name} on their own phone</h2>
      <p>They get their own Aarohi, in their language. You each see only your own side.</p>
      <label>Your name<input required maxlength="40" ...${field('mine')}/></label>
      <label>Their name<input required maxlength="40" ...${field('theirs')}/></label>
      <label>Their language<select ...${field('lang')}>${Object.entries(state.languages).map(([id, name]) => html`<option value=${id}>${name}</option>`)}</select></label>
      <small>If you’ve already played their part here, they’ll see it. Press Start over first for a clean start.</small>
      ${note && html`<p class="error" role="alert">${note}</p>`}
      <div class="row"><button class="main grow">Make the link</button><button type="button" class="plain" onClick=${() => box.current.close()}>Cancel</button></div></form>`
    : html`<h2>Send this link to ${f.theirs}</h2>
      <p>It works once, on the first phone that joins. Send it only to them.</p>
      <input readonly aria-label="Private link" value=${url} onFocus=${(e) => e.target.select()}/>
      ${!state.public && html`<p class="error">This copy runs only on your computer, so the link won’t open on another phone. Use the live site for that.</p>`}
      <a class="button" href=${`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
      <button onClick=${() => navigator.clipboard.writeText(url).then(() => setNote('Copied.'), () => setNote('Select the link above and copy it.'))}>Copy link</button>
      ${note && html`<p role="status">${note}</p>`}
      <small>Once they join, you can’t see their side here. Everything is forgotten after 2 hours without use, if the demo restarts, or when you press Start over.</small>
      <button class="plain" onClick=${() => box.current.close()}>Close</button>`}</dialog>`;
}

/** One person's own phone, filling the screen. */
function GuestApp() {
  const [state, setState] = useState(null);
  const [hello, setHello] = useState(null);
  const [problem, setProblem] = useState('');
  const [toast, setToast] = useState('');
  const latest = useRef(0);
  const [joined, setJoined] = useState(false);
  const send = async (path) => {
    const res = await fetch(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: location.hash.slice(1) }) });
    const reply = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(reply.error ?? 'Something went wrong. Please try again.');
    return reply;
  };
  const enter = () => { history.replaceState(null, '', '/guest/'); setJoined(true); };
  const load = async () => {
    const n = ++latest.current;
    try {
      const res = await fetch(`${API}/state`);
      const next = await res.json();
      if (n !== latest.current) return;
      if (!res.ok) return setProblem(next.error);
      setProblem(''); setState(next);
    } catch { if (n === latest.current) setToast('No connection. Trying again…'); }
  };
  useEffect(() => {
    if (location.hash.length < 2) return setJoined(true);
    send('look').then((r) => (r.joined ? enter() : setHello(r)), (e) => setProblem(e.message));
  }, []);
  useEffect(() => {
    if (!joined) return;
    let changes; let again;
    const listen = () => {
      changes = new EventSource(`${API}/changes`);
      changes.onmessage = load;
      changes.onerror = () => { load(); if (changes.readyState === EventSource.CLOSED) { clearTimeout(again); again = setTimeout(listen, 10_000); } };
    };
    // Phones pause the page while another app is open.
    const back = () => { if (!document.hidden) load(); };
    listen(); load(); document.addEventListener('visibilitychange', back);
    return () => { changes.close(); clearTimeout(again); document.removeEventListener('visibilitychange', back); };
  }, [joined]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t); }, [toast]);
  const ask = (promise) => promise.then(() => true, (e) => { setToast(e.message); return false; });
  const v = state && Object.values(state.views)[0];
  const w = wordsFor(v?.me.lang ?? 'en');
  if (problem) return html`<main class="own"><div class="phone two"><div class="body welcome"><${Aarohi} mood="concern"/><p role="alert">${w.any(problem)}</p></div></div></main>`;
  if (hello && !joined) return html`<main class="own"><div class="phone two"><div class="body welcome"><${Aarohi} mood="happy"/><h2>${hello.title}</h2>${hello.lines.map((l) => html`<p>${l}</p>`)}
    <button class="main" onClick=${() => send('join').then(enter, (e) => setProblem(e.message))}>${hello.join}</button></div></div></main>`;
  if (!v) return html`<p style="padding:24px">Loading…</p>`;
  return html`<main class="own"><${Phone} two v=${v} state=${state} ask=${ask}/></main>${toast && html`<div class="toast" role="alert">${w.any(toast)}</div>`}`;
}

function App() {
  const [inviting, setInviting] = useState(null);
  const [state, setState] = useState(null);
  const [other, setOther] = useState('');
  const [seen, setSeen] = useState({});
  const [toast, setToast] = useState('');
  const [problem, setProblem] = useState('');
  const seq = useRef(0);
  const world = useRef(0);
  const shown = useRef(other);
  shown.current = other;
  const latest = useRef(0);
  const demo = useRef(null);
  const load = async () => {
    const n = ++latest.current;
    const reply = await fetch(`${API}/state?for=madhav,${shown.current}`);
    const next = await reply.json();
    if (!reply.ok) return setProblem(next.error);
    setProblem('');
    if (n !== latest.current) return;
    if (next.demo !== demo.current || !(next.views[shown.current] || next.away.includes(shown.current))) {
      demo.current = next.demo; seq.current = next.focus.seq; world.current++; setSeen({});
      if (next.focus.person !== shown.current) return setOther(next.focus.person);
    }
    // Follow the story: show the phone that something was just sent to.
    if (next.focus.seq < seq.current) { seq.current = 0; world.current++; setSeen({}); }
    if (next.focus.seq > seq.current) {
      seq.current = next.focus.seq;
      if (next.focus.person !== shown.current) return setOther(next.focus.person);
    }
    setState(next);
  };
  useEffect(() => { load(); }, [other]);
  useEffect(() => {
    const changes = new EventSource(`${API}/changes`);
    changes.onmessage = load;
    return () => changes.close();
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t); }, [toast]);
  const ask = (promise) => promise.then(() => true, (e) => { setToast(e.message); return false; });
  if (problem) return html`<p role="alert" style="padding:24px">${problem}</p>`;
  if (!state || !(state.views[other] || state.away.includes(other))) return html`<p style="padding:24px">Loading…</p>`;
  const right = state.views[other];
  const people = state.people.filter((p) => p.id !== 'madhav');
  const count = Object.fromEntries(people.map((p) => [p.id, p.count]));
  if (seen[other] !== count[other]) setSeen({ ...seen, [other]: count[other] });
  return html`
    <header class="top"><div class="title"><h1>${state.demos[state.demo]}</h1></div>
      <div class="people" role="group" aria-label="Demo">${Object.entries(state.demos).map(([id, title]) => html`<button aria-pressed=${id === state.demo} title=${title} onClick=${() => { if (id !== state.demo) { stop(); ask(post('demo', { demo: id })); } }}>Demo ${id}</button>`)}</div><b>${day(state.today, { weekday: 'long', day: 'numeric', month: 'long' })}</b>
      ${!state.story.includes('home') && html`<button onClick=${() => ask(post('fillIn'))}>Skip setup</button>`}
      <button class="main" onClick=${() => { stop(); ask(post('nextDay')); }}>Next day</button><button onClick=${() => { stop(); world.current++; setSeen({}); numbers.clear(); ask(post('reset')); }}>Start over</button></header>
    ${(state.public || state.limited) && html`<p class="notice">${state.limited ? 'The demo has used up its Sarvam requests for now, so simple rules and your browser’s voice have taken over.' : 'A demo with pretend people. Only you, and anyone you send a link to, can use it, and it is forgotten after 2 hours without use. What you type, say or upload goes to Sarvam, so please don’t use real private details.'}</p>`}
    <main class="stage">
      <section><div class="caption"><h2>${state.views.madhav.me.name.split(' ')[0] || 'Madhav'}’s phone</h2></div><${Phone} key=${`m${world.current}`} v=${state.views.madhav} state=${state} ask=${ask} inviteOut=${setInviting}/></section>
      <aside class="guide"><${Story} key=${state.demo} steps=${STORY[state.demo]} done=${state.story}/>
        <section class="more"><h3>More to try</h3><${More} title="Use two real phones" steps=${GUEST_STORY} done=${state.story}/><${More} title="Set a call goal" steps=${GOAL_STORY} done=${state.story}/><${More} title="Give Aarohi a whole task" steps=${AGENT_STORY} done=${state.story}/>${state.demo === '1' && html`<${More} title="Legacy Vault" steps=${VAULT_STORY} done=${state.story}/>`}</section>
        <details class="services"><summary>Powered by Sarvam <small>${state.calls.mind + state.calls.voice} requests</small></summary>
          <label><input type="checkbox" checked=${state.use.mind} disabled=${!state.available} onChange=${(e) => ask(post('use', { mind: e.target.checked }))}/><span>Understanding<br/><small>Sarvam 105B, Translate, Vision, Prism and embeddings. ${state.calls.mind} requests${state.calls.failed ? `, ${state.calls.failed} failed` : ''}</small></span></label>
          <label><input type="checkbox" checked=${state.use.voice} disabled=${!state.available} onChange=${(e) => ask(post('use', { voice: e.target.checked }))}/><span>Voice<br/><small>Saaras listens, Bulbul speaks. ${state.calls.voice} requests</small></span></label>
          <small>Switched off, simple rules and the browser’s own voice take over. Chrome then sends recordings to Google.</small></details></aside>
      <section><div class="caption"><div class="people">${people.map((p) => html`<button aria-pressed=${p.id === other} onClick=${() => setOther(p.id)}>${p.name}${p.relation ? `, ${p.relation}` : ''}${p.id !== other && !state.away.includes(p.id) && p.count > (seen[p.id] ?? 0) && html`<span class="dot" title="New"></span>`}</button>`)}
          ${state.story.includes('home') && !!people.find((p) => p.id === other)?.relation && !state.away.includes(other) && html`<button class="out" onClick=${() => setInviting(other)}>Invite on a real phone</button>`}</div></div>
        ${!right && html`<div class="phone two"><div class="body welcome"><${Aarohi} mood="happy"/><h2>${people.find((p) => p.id === other)?.name} is on their own phone</h2><p>Only they can see their side now. Their answers come to your phone here.</p><small>To play both parts again, press Start over. It clears everything for both of you.</small></div></div>`}
        ${right && html`<${Phone} key=${`${other}${world.current}`} two v=${right} state=${state} ask=${ask}/>`}</section>
    </main>${inviting && html`<${InviteOut} key=${inviting} state=${state} to=${inviting} close=${() => setInviting(null)}/>`}${toast && html`<div class="toast" role="alert">${toast}</div>`}`;
}
render(html`<${GUEST ? GuestApp : App}/>`, document.getElementById('app'));
